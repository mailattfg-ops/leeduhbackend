import { z } from 'zod';
import { AppError, badRequest, conflict, notFound } from '../../common/errors.ts';
import { sha256 } from '../../common/tokens.ts';
import { db, type Tx } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { Emirate, type FinancialStatus, type OrderStatus } from '../../generated/prisma/enums.ts';
import { allocateStock, releaseStock, reserveStock } from '../inventory/inventory.service.ts';
import { applyPromotions, type Discount } from '../promotions/promotions.ts';
import { activeBundles, activeOffers, assertCustomerLimit, couponProblem } from '../promotions/promotions.service.ts';
import { getSetting } from '../settings/settings.service.ts';
import { availableStock, loadCart, type CartLine } from '../shopper/shopper.service.ts';
import { calculateTotals, quoteHash, type DeliveryMethod } from './pricing.ts';

const line = (max = 120) => z.string().trim().min(1).max(max);
const optionalLine = (max = 120) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const phone = z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number');

export const addressSchema = z.object({
  recipientName: line(), phone, emirate: z.enum(Emirate), city: line(), area: line(), street: line(200), building: line(),
  apartment: optionalLine(), landmark: optionalLine(200), instructions: optionalLine(500),
  /** Taken from the browser only when the customer presses "use my location". */
  coordinates: z.string().regex(/^-?\d{1,2}(\.\d{1,6})?,-?\d{1,3}(\.\d{1,6})?$/, 'Enter a valid position').nullish().transform((v) => v ?? null),
});
export const orderRequestSchema = z.object({
  customer: z.object({ fullName: line(), email: z.email().toLowerCase(), phone }),
  address: addressSchema,
  deliveryMethod: z.enum(['standard', 'express']),
  locale: z.enum(['en', 'ar']).default('en'),
  quoteHash: z.string().length(64),
});
export type OrderRequest = z.infer<typeof orderRequestSchema>;

const MAX_OPEN_REQUESTS = 5;
const imageOf = ({ variant }: Pick<CartLine, 'variant'>) => variant.image?.url ?? variant.product.images[0]?.media.url ?? null;
const isBuyable = (item: CartLine) => item.variant.active && item.variant.product.status === 'PUBLISHED';

/** Prices the stored bag with current catalogue data; nothing from the browser is trusted. */
export async function quoteCart(client: Tx, shopperId: string | undefined, emirate?: Emirate, method: DeliveryMethod = 'standard') {
  const cart = shopperId ? await loadCart(client, shopperId) : [];
  // Sequential: inside a transaction every query shares one connection.
  const tax = await getSetting('tax', client);
  const zone = emirate ? await client.shippingZone.findUnique({ where: { emirate } }) : null;
  const items = cart.map((item) => ({
    variantId: item.variantId,
    productSlug: item.variant.product.slug,
    nameEn: item.variant.product.nameEn,
    nameAr: item.variant.product.nameAr,
    labelEn: item.variant.labelEn,
    labelAr: item.variant.labelAr,
    imageUrl: imageOf(item),
    unitPriceFils: item.variant.priceFils,
    quantity: item.quantity,
    lineTotalFils: item.variant.priceFils * item.quantity,
    available: isBuyable(item) ? Math.max(availableStock(item.variant.inventory), 0) : 0,
  }));
  const priced = items.filter((i) => i.available > 0);
  const buyable = cart.filter(isBuyable).filter((c) => availableStock(c.variant.inventory) > 0);
  const coupon = shopperId ? ((await client.shopper.findUnique({ where: { id: shopperId }, include: { coupon: true } }))?.coupon ?? null) : null;
  const blocked = coupon && (await couponProblem(client, coupon));
  const promo = applyPromotions(
    buyable.map(({ variant, quantity }) => ({
      variantId: variant.id, productId: variant.productId, categoryId: variant.product.categoryId,
      collectionIds: variant.product.collections.map((c) => c.collectionId), unitPriceFils: variant.priceFils, quantity,
    })),
    await activeBundles(client), await activeOffers(client), blocked ? null : coupon,
  );
  const discounts: Discount[] = promo.discounts;
  const untaxed = buyable.filter((c) => c.variant.product.taxCategory !== 'STANDARD').reduce((sum, c) => sum + (promo.net.get(c.variantId) ?? 0), 0);
  const totals = calculateTotals(priced, tax, zone, method, discounts.reduce((sum, d) => sum + d.amountFils, 0), promo.freeDelivery, untaxed);
  const problem = blocked ?? promo.couponProblem ?? (promo.freeDelivery && method === 'express' ? ('STANDARD_ONLY' as const) : null);
  const couponView = coupon && { code: coupon.code, type: coupon.type, problem };
  const belowMinimum = Boolean(zone?.minSubtotalFils && totals.subtotalFils - totals.discountFils < zone.minSubtotalFils);
  const canSubmit = items.length > 0 && totals.shippingFils !== null && !belowMinimum && items.every((i) => i.quantity <= i.available);
  return { items, totals, discounts, coupon: couponView, appliedCoupon: couponView && !couponView.problem ? coupon : null, canSubmit, belowMinimum, quoteHash: quoteHash(priced, totals), cart, tax, net: promo.net };
}

export async function submitOrder(shopperId: string, userId: string | null, idempotencyKey: string, input: OrderRequest) {
  if (!env.ORDER_REQUESTS_ENABLED) throw new AppError(503, 'ORDERING_DISABLED', 'Order requests are not open yet');
  const requestHash = sha256(JSON.stringify(input));

  return db.$transaction(
    async (tx) => {
      // Serialises submissions from one shopper, so double clicks cannot race each other.
      await tx.$queryRaw`SELECT 1 FROM "Shopper" WHERE id = ${shopperId}::uuid FOR UPDATE`;
      const previous = await tx.order.findUnique({ where: { shopperId_idempotencyKey: { shopperId, idempotencyKey } } });
      if (previous) {
        if (previous.requestHash !== requestHash) throw conflict('IDEMPOTENCY_MISMATCH', 'This submission was already used for a different order');
        return { reference: previous.reference, replayed: true };
      }

      const open = await tx.order.count({ where: { status: 'REQUESTED', OR: [{ shopperId }, ...(userId ? [{ userId }] : [])] } });
      if (open >= MAX_OPEN_REQUESTS) throw new AppError(429, 'TOO_MANY_OPEN_REQUESTS', 'You already have several open order requests. Please contact us.');

      // Locking the coupon makes its usage limits exact when several orders arrive together.
      await tx.$queryRaw`SELECT 1 FROM "Coupon" WHERE id = (SELECT "couponId" FROM "Shopper" WHERE id = ${shopperId}::uuid) FOR UPDATE`;
      const quote = await quoteCart(tx, shopperId, input.address.emirate, input.deliveryMethod);
      if (!quote.items.length) throw badRequest('EMPTY_BAG', 'Your bag is empty');
      if (quote.totals.shippingFils === null) throw badRequest('DELIVERY_UNAVAILABLE', 'Delivery is not available for this emirate and method');
      if (quote.belowMinimum) throw badRequest('BELOW_MINIMUM', 'Your order is below the minimum for this emirate');
      if (!quote.canSubmit) throw conflict('INSUFFICIENT_STOCK', 'An item in your bag just sold out or has fewer left');
      if (quote.quoteHash !== input.quoteHash) throw conflict('QUOTE_CHANGED', 'Prices or delivery changed. Please review your order again.');

      const coupon = quote.appliedCoupon;
      if (coupon) await assertCustomerLimit(tx, coupon, input.customer.email, userId);

      const { reservationHours, orderPrefix } = await getSetting('checkout', tx);
      const [{ n } = { n: 0n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('order_reference_seq') AS n`;
      const { phone: recipientPhone, ...address } = input.address;
      const { subtotalFils, discountFils, shippingFils, vatFils, pricesIncludeVat, totalFils } = quote.totals;
      const order = await tx.order.create({
        data: {
          reference: `${orderPrefix}-${new Date().getUTCFullYear()}-${n}`,
          shopperId, userId, idempotencyKey, requestHash,
          customerName: input.customer.fullName, customerEmail: input.customer.email, customerPhone: input.customer.phone,
          locale: input.locale, ...address, recipientPhone, deliveryMethod: input.deliveryMethod,
          subtotalFils, discountFils, shippingFils, vatFils, totalFils,
          couponCode: coupon?.code ?? null, discounts: quote.discounts as unknown as Prisma.InputJsonValue,
          ...(coupon && { redemption: { create: { couponId: coupon.id, customerEmail: input.customer.email, userId } } }),
          vatRateBps: quote.tax.status === 'REGISTERED' ? quote.tax.rateBps : null,
          pricesIncludeVat: quote.tax.status === 'REGISTERED' ? pricesIncludeVat : null,
          deliveryTaxed: quote.tax.status === 'REGISTERED' ? quote.tax.deliveryTaxed : null,
          items: {
            create: quote.cart.map(({ variant, quantity }) => ({
              variantId: variant.id, sku: variant.sku, nameEn: variant.product.nameEn, nameAr: variant.product.nameAr, variantLabel: variant.labelEn,
              imageUrl: imageOf({ variant }), unitPriceFils: variant.priceFils, quantity, lineTotalFils: variant.priceFils * quantity,
              taxCategory: variant.product.taxCategory, discountFils: variant.priceFils * quantity - (quote.net.get(variant.id) ?? variant.priceFils * quantity),
            })),
          },
          history: { create: { field: 'status', toValue: 'REQUESTED', actorId: userId } },
        },
      });
      await reserveStock(tx, order.id, quote.cart, new Date(Date.now() + reservationHours * 3_600_000));
      await tx.notificationJob.create({
        data: { dedupeKey: `order-requested:${order.id}`, type: 'ORDER_REQUESTED', recipient: order.customerEmail, payload: { orderId: order.id } },
      });
      const { contactEmail } = await getSetting('store', tx);
      if (contactEmail) await tx.notificationJob.create({ data: { dedupeKey: `order-received:${order.id}`, type: 'ORDER_RECEIVED_STAFF', recipient: contactEmail, payload: { orderId: order.id } } });
      await tx.cartItem.deleteMany({ where: { shopperId } });
      await tx.shopper.update({ where: { id: shopperId }, data: { couponId: null } });
      return { reference: order.reference, replayed: false };
    },
    { timeout: 15_000 },
  );
}

/** PROCESSING and COMPLETED belong to the paid flow, which stays closed until payments exist. */
const transitions: Record<OrderStatus, OrderStatus[]> = {
  REQUESTED: ['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'],
  PENDING: ['CONFIRMED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};
const needsPayment = (to: OrderStatus, financial: FinancialStatus) => (to === 'PROCESSING' || to === 'COMPLETED') && financial !== 'PAID';

export async function changeOrderStatus(tx: Tx, orderId: string, to: OrderStatus, actorId: string | null, reason?: string) {
  await tx.$queryRaw`SELECT 1 FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw notFound('Order');
  if (!transitions[order.status].includes(to)) throw conflict('INVALID_TRANSITION', `An order cannot go from ${order.status} to ${to}`);
  if (needsPayment(to, order.financialStatus)) throw conflict('PAYMENT_REQUIRED', 'Unpaid orders cannot be processed');
  if (to === 'CANCELLED' && !['UNFULFILLED', 'PICKING', 'PACKED'].includes(order.fulfillmentStatus)) throw conflict('ALREADY_SHIPPED', 'This order has already left the warehouse');
  if (to === 'COMPLETED' && order.fulfillmentStatus !== 'DELIVERED') throw conflict('NOT_DELIVERED', 'Only delivered orders can be completed');
  if (to === 'CONFIRMED' && actorId) await allocateStock(tx, orderId, actorId);
  if (to === 'CANCELLED' || to === 'EXPIRED') {
    await releaseStock(tx, orderId, actorId ?? undefined);
    await tx.couponRedemption.updateMany({ where: { orderId, releasedAt: null }, data: { releasedAt: new Date() } });
  }
  if (to === 'CONFIRMED' || to === 'CANCELLED' || to === 'EXPIRED') await tx.notificationJob.create({ data: { dedupeKey: `order-${to.toLowerCase()}:${orderId}`, type: `ORDER_${to}`, recipient: order.customerEmail, payload: { orderId } } });
  await tx.orderStatusHistory.create({ data: { orderId, field: 'status', fromValue: order.status, toValue: to, actorId, reason: reason ?? null } });
  return tx.order.update({ where: { id: orderId }, data: { status: to } });
}

/** Safe to run repeatedly or on several servers: the row lock and status check allow one winner. */
export async function expireReservations(now = new Date()) {
  const due = await db.order.findMany({
    where: { status: { in: ['REQUESTED', 'PENDING'] }, reservations: { some: { status: 'ACTIVE', expiresAt: { lte: now } } } },
    select: { id: true },
    take: 100,
  });
  let expired = 0;
  for (const { id } of due) {
    try {
      await db.$transaction((tx) => changeOrderStatus(tx, id, 'EXPIRED', null, 'Reservation expired'));
      expired += 1;
    } catch (err) {
      if (!(err instanceof AppError && err.code === 'INVALID_TRANSITION')) throw err;
    }
  }
  return expired;
}
