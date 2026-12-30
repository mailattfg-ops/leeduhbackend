import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppError, badRequest, conflict, notFound } from '../../common/errors.ts';
import { idParam, ok } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { Emirate, RequestType } from '../../generated/prisma/enums.ts';
import { limiter } from '../../middleware/security.ts';
import { attachCoupon, activeOffers, running } from '../promotions/promotions.service.ts';
import { addPhoto, photoBody } from '../media/photos.ts';
import { createRequest, isOpen } from '../orders/requests.service.ts';
import { getSetting } from '../settings/settings.service.ts';
import { productInclude, toPublicProduct } from '../catalog/catalog.service.ts';
import { orderRequestSchema, quoteCart, submitOrder } from '../orders/order.service.ts';
import { customerOrderInclude, toCustomerOrder } from '../orders/order.view.ts';
import { ensureShopper, findShopper, MAX_QUANTITY, setCartItem } from './shopper.service.ts';

export const shopperRoutes = Router();

const quoteQuery = z.object({ emirate: z.enum(Emirate).optional(), method: z.enum(['standard', 'express']).default('standard') });
async function cartView(shopperId: string | undefined, query: unknown = {}) {
  const { emirate, method } = quoteQuery.parse(query);
  const { items, totals, discounts, coupon, canSubmit, belowMinimum, quoteHash } = await quoteCart(db, shopperId, emirate, method);
  return { items, totals, discounts, coupon, canSubmit, belowMinimum, quoteHash };
}

shopperRoutes.get('/cart', async (req, res) => ok(res, await cartView((await findShopper(req))?.id, req.query)));

const quantity = z.number().int().min(1).max(MAX_QUANTITY);
export const cartAddBody = z.object({ variantId: z.uuid(), quantity: quantity.default(1) });
shopperRoutes.post('/cart/items', async (req, res) => {
  const body = cartAddBody.parse(req.body);
  const shopper = await ensureShopper(req, res);
  await setCartItem(shopper.id, body.variantId, body.quantity, 'add');
  ok(res, await cartView(shopper.id), 'Added to bag');
});

/** Swaps one size for another and keeps the quantity; the old line stays if the new size cannot be added. */
export const cartSwapBody = z.object({ variantId: z.uuid() });
shopperRoutes.post('/cart/items/:variantId/swap', async (req, res) => {
  const [from, { variantId: to }] = [idParam(req, 'variantId'), cartSwapBody.parse(req.body)];
  const shopper = await findShopper(req);
  const line = shopper && (await db.cartItem.findUnique({ where: { shopperId_variantId: { shopperId: shopper.id, variantId: from } }, include: { variant: true } }));
  if (!line || !(await db.productVariant.count({ where: { id: to, productId: line.variant.productId } }))) throw notFound('Product');
  if (from !== to) {
    await setCartItem(shopper.id, to, line.quantity, 'add');
    await db.cartItem.deleteMany({ where: { shopperId: shopper.id, variantId: from } });
  }
  ok(res, await cartView(shopper.id));
});

export const cartQuantityBody = z.object({ quantity });
shopperRoutes.put('/cart/items/:variantId', async (req, res) => {
  const shopper = await ensureShopper(req, res);
  await setCartItem(shopper.id, idParam(req, 'variantId'), cartQuantityBody.parse(req.body).quantity, 'set');
  ok(res, await cartView(shopper.id));
});

shopperRoutes.delete('/cart/items/:variantId', async (req, res) => {
  const shopper = await findShopper(req);
  if (shopper) await db.cartItem.deleteMany({ where: { shopperId: shopper.id, variantId: idParam(req, 'variantId') } });
  ok(res, await cartView(shopper?.id));
});

export const couponCodeBody = z.object({ code: z.string().trim().min(1).max(40) });
shopperRoutes.put('/cart/coupon', limiter(20, 15), async (req, res) => {
  const { code } = couponCodeBody.parse(req.body);
  const shopper = await ensureShopper(req, res);
  await attachCoupon(shopper.id, code);
  ok(res, await cartView(shopper.id));
});
shopperRoutes.delete('/cart/coupon', async (req, res) => {
  const shopper = await findShopper(req);
  if (shopper) await db.shopper.update({ where: { id: shopper.id }, data: { couponId: null } });
  ok(res, await cartView(shopper?.id));
});

export const bundleAddBody = z.strictObject({ variantIds: z.array(z.uuid()).max(12).default([]) });
/** Adds every item of a set, or the ones the customer picked. The discount appears once the full set is in the bag. */
shopperRoutes.post('/bundles/:id/add', async (req, res) => {
  const bundle = await db.bundle.findFirst({ where: { id: idParam(req), ...running() }, include: { items: true } });
  if (!bundle) throw notFound('Set');
  const { variantIds } = bundleAddBody.parse(req.body ?? {});
  const chosen = bundle.chooseCount ? bundle.items.filter((i) => variantIds.includes(i.variantId)) : bundle.items;
  if (bundle.chooseCount && (chosen.length !== bundle.chooseCount || new Set(variantIds).size !== bundle.chooseCount)) throw badRequest('CHOOSE_ITEMS', `Choose ${bundle.chooseCount} different items for this set`);
  const shopper = await ensureShopper(req, res);
  for (const item of chosen) await setCartItem(shopper.id, item.variantId, item.quantity, 'add');
  ok(res, await cartView(shopper.id), 'Added to bag');
});

async function wishlist(shopperId: string | undefined) {
  if (!shopperId) return [];
  const rows = await db.wishlistItem.findMany({
    where: { shopperId, product: { status: 'PUBLISHED' } },
    include: { product: { include: productInclude } },
    orderBy: { createdAt: 'desc' },
  });
  const offers = await activeOffers();
  return rows.map((r) => toPublicProduct(r.product, offers));
}
shopperRoutes.get('/wishlist', async (req, res) => ok(res, await wishlist((await findShopper(req))?.id)));
shopperRoutes.put('/wishlist/:productId', async (req, res) => {
  const productId = idParam(req, 'productId');
  if (!(await db.product.count({ where: { id: productId, status: 'PUBLISHED' } }))) throw notFound('Product');
  const key = { shopperId: (await ensureShopper(req, res)).id, productId };
  await db.wishlistItem.upsert({ where: { shopperId_productId: key }, create: key, update: {} });
  ok(res, await wishlist(key.shopperId));
});
shopperRoutes.delete('/wishlist/:productId', async (req, res) => {
  const shopper = await findShopper(req);
  if (shopper) await db.wishlistItem.deleteMany({ where: { shopperId: shopper.id, productId: idParam(req, 'productId') } });
  ok(res, await wishlist(shopper?.id));
});

shopperRoutes.post('/orders', limiter(20, 60), async (req, res) => {
  const key = z.uuid({ error: 'An Idempotency-Key header is required' }).parse(req.get('idempotency-key'));
  const input = orderRequestSchema.parse(req.body);
  const shopper = await findShopper(req);
  if (!shopper) throw new AppError(400, 'EMPTY_BAG', 'Your bag is empty');
  const { reference, replayed } = await submitOrder(shopper.id, req.user?.id ?? null, key, input);
  ok(res, { reference }, 'Your order request has been received. No payment has been taken.', replayed ? 200 : 201);
});

/** Owner only: the signed-in customer, or the guest browser that placed it. Others get the same 404. */
async function ownOrder(req: Request) {
  const shopper = await findShopper(req);
  const order = await db.order.findUnique({ where: { reference: String(req.params['reference']) }, include: customerOrderInclude });
  const owns = order && (order.userId ? order.userId === req.user?.id : order.shopperId === shopper?.id);
  if (!owns) throw notFound('Order');
  return order;
}
const orderView = async (req: Request) => toCustomerOrder(await ownOrder(req), await getSetting('returns'));
shopperRoutes.get('/orders/:reference', async (req, res) => ok(res, await orderView(req)));

/** Items are required for a return. A refund without items asks for the whole order. */
export const customerRequestBody = z.strictObject({
  type: z.enum(RequestType), reason: z.string().trim().min(3).max(1000),
  items: z.array(z.strictObject({ orderItemId: z.uuid(), quantity })).max(50).default([]),
});
shopperRoutes.post('/orders/:reference/requests', limiter(20, 60), async (req, res) => {
  const body = customerRequestBody.parse(req.body);
  await createRequest((await ownOrder(req)).id, body, await getSetting('returns'));
  ok(res, await orderView(req), 'We have received your request and will reply soon.', 201);
});

async function ownRequest(req: Request) {
  const id = idParam(req);
  const request = (await ownOrder(req)).requests.find((r) => r.id === id);
  if (!request) throw notFound('Request');
  return request;
}
export const returnTrackingBody = z.strictObject({ returnTracking: z.string().trim().min(3).max(200) });
shopperRoutes.put('/orders/:reference/requests/:id/tracking', async (req, res) => {
  const { returnTracking } = returnTrackingBody.parse(req.body);
  const { id } = await ownRequest(req);
  const { count } = await db.customerRequest.updateMany({ where: { id, type: 'RETURN', status: 'APPROVED' }, data: { returnTracking } });
  if (!count) throw conflict('NOT_ALLOWED', 'This is not possible for the order in its current state');
  ok(res, await orderView(req), 'Saved');
});
shopperRoutes.post('/orders/:reference/requests/:id/photos', limiter(20, 60), photoBody, async (req, res) => {
  const request = await ownRequest(req);
  if (request.type !== 'RETURN' || !isOpen(request.status)) throw conflict('NOT_ALLOWED', 'This is not possible for the order in its current state');
  await addPhoto({ requestId: request.id }, req.body);
  ok(res, await orderView(req), 'Photo added', 201);
});

/** Puts whatever is still sold back in the bag at today's prices and says what was left out. */
shopperRoutes.post('/orders/:reference/reorder', async (req, res) => {
  const order = await ownOrder(req);
  const shopper = await ensureShopper(req, res);
  const unavailable: string[] = [];
  for (const item of order.items) {
    try {
      await setCartItem(shopper.id, item.variantId, item.quantity, 'add');
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      unavailable.push(item.nameEn);
    }
  }
  ok(res, { unavailable });
});
