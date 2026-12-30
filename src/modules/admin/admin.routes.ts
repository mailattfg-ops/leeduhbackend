import { Router } from 'express';
import { z } from 'zod';
import { audit, staffNames } from '../../common/audit.ts';
import { AppError, badRequest, forbidden, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { AdjustmentType, Emirate, FinancialStatus, FulfillmentStatus, OrderStatus, ProductStatus, TaxCategory } from '../../generated/prisma/enums.ts';
import { currentUser, requirePermission } from '../auth/session.ts';
import { productInclude } from '../catalog/catalog.service.ts';
import { adjustStock } from '../inventory/inventory.service.ts';
import { orderDocument } from '../documents/documents.service.ts';
import { changeFulfilment, shipmentData } from '../orders/fulfilment.service.ts';
import { changeOrderStatus } from '../orders/order.service.ts';
import { getSetting, settingSchemas, type SettingKey } from '../settings/settings.service.ts';

import { catalogAdmin } from './catalog.admin.ts';
import { customersAdmin } from './customers.admin.ts';
import { insightsAdmin } from './insights.admin.ts';
import { marketingAdmin } from './marketing.admin.ts';

export const adminRoutes = Router();
adminRoutes.use((req, _res, next) => {
  // Staff only from here on; each route then checks its own permission.
  const user = currentUser(req);
  if (!user.permissions.length) throw forbidden();
  if (user.needsMfa) throw new AppError(403, 'MFA_SETUP_REQUIRED', 'Turn on two-step sign-in to open the admin area');
  next();
});
adminRoutes.use(catalogAdmin, marketingAdmin, customersAdmin, insightsAdmin);

// Products ------------------------------------------------------------------------------------
adminRoutes.get('/products', requirePermission('products:read'), async (req, res) => {
  const q = pageQuery.extend({ search: z.string().trim().max(100).optional(), status: z.enum(ProductStatus).optional(), category: z.uuid().optional(), sort: z.enum(['position', 'name', 'newest', 'updated']).default('position') }).parse(req.query);
  const orderBy: Record<typeof q.sort, Prisma.ProductOrderByWithRelationInput[]> = { position: [{ sortOrder: 'asc' }, { nameEn: 'asc' }], name: [{ nameEn: 'asc' }], newest: [{ createdAt: 'desc' }], updated: [{ updatedAt: 'desc' }] };
  const where: Prisma.ProductWhereInput = {
    ...(q.category && { categoryId: q.category }),
    ...(q.status && { status: q.status }),
    ...(q.search && { OR: [{ nameEn: { contains: q.search, mode: 'insensitive' } }, { nameAr: { contains: q.search } }, { variants: { some: { sku: { contains: q.search, mode: 'insensitive' } } } }] }),
  };
  const [rows, total] = await Promise.all([
    db.product.findMany({ where, include: productInclude, orderBy: orderBy[q.sort], skip: (q.page - 1) * q.limit, take: q.limit }),
    db.product.count({ where }),
  ]);
  // What the shop pays is only for people who set prices.
  const seesCost = currentUser(req).permissions.includes('products:write');
  paginated(res, seesCost ? rows : rows.map((p) => ({ ...p, variants: p.variants.map(({ costFils: _hidden, ...v }) => v) })), total, q);
});

const text = z.string().trim().max(5000).nullable();
export const productPatch = z.strictObject({
  nameEn: z.string().trim().min(1).max(160), nameAr: text, subtitleEn: text, subtitleAr: text, descriptionEn: text, descriptionAr: text,
  familyEn: text, familyAr: text, topNotesEn: text, topNotesAr: text, heartNotesEn: text, heartNotesAr: text, baseNotesEn: text, baseNotesAr: text,
  badgeEn: text, badgeAr: text, taxCategory: z.enum(TaxCategory), featured: z.boolean(), bestseller: z.boolean(), newArrival: z.boolean(), color: text, highlight: text, sortOrder: z.number().int().min(0), status: z.enum(ProductStatus), seoTitle: text, seoDescription: text, seoTitleAr: text, seoDescriptionAr: text, format: z.string().trim().min(1).max(60),
}).partial();

/** The same change for many products at once. Archived products keep their orders and can be restored. */
export const productBulk = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100), set: z.strictObject({ status: z.enum(ProductStatus), featured: z.boolean(), bestseller: z.boolean(), newArrival: z.boolean() }).partial() });
adminRoutes.post('/products/bulk', requirePermission('products:write'), async (req, res) => {
  const { ids, set } = productBulk.parse(req.body);
  const count = await db.$transaction(async (tx) => {
    const changed = await tx.product.updateMany({ where: { id: { in: ids } }, data: set });
    await audit(tx, req, 'PRODUCT_BULK_UPDATE', 'Product', 'many', undefined, { ids, set });
    return changed.count;
  });
  ok(res, { count }, 'Products saved');
});

adminRoutes.patch('/products/:id', requirePermission('products:write'), async (req, res) => {
  const id = idParam(req);
  const data = productPatch.parse(req.body);
  const product = await db.$transaction(async (tx) => {
    const before = await tx.product.findUniqueOrThrow({ where: { id } });
    await audit(tx, req, 'PRODUCT_UPDATE', 'Product', id, before, data);
    return tx.product.update({ where: { id }, data, include: productInclude });
  });
  ok(res, product, 'Product saved');
});

export const variantPatch = z.strictObject({
  labelEn: z.string().trim().min(1).max(60), labelAr: z.string().trim().max(60).nullable(), sku: z.string().trim().regex(/^[A-Z0-9-]{3,60}$/), costFils: z.number().int().min(0).nullable(),
  priceFils: z.number().int().min(1).max(100_000_000), compareAtFils: z.number().int().min(1).nullable(), active: z.boolean(),
  imageId: z.uuid().nullable(), weightGrams: z.number().int().min(1).max(100_000).nullable(),
}).partial();

adminRoutes.patch('/variants/:id', requirePermission('products:write'), async (req, res) => {
  const id = idParam(req);
  const data = variantPatch.parse(req.body);
  const variant = await db.$transaction(async (tx) => {
    const before = await tx.productVariant.findUniqueOrThrow({ where: { id } });
    const compareAt = data.compareAtFils === undefined ? before.compareAtFils : data.compareAtFils;
    if (compareAt !== null && compareAt <= (data.priceFils ?? before.priceFils)) {
      throw badRequest('INVALID_COMPARE_AT', 'The previous price must be higher than the selling price');
    }
    await audit(tx, req, 'VARIANT_UPDATE', 'ProductVariant', id, before, data);
    return tx.productVariant.update({ where: { id }, data });
  });
  ok(res, variant, 'Size saved');
});

export const stockAdjustmentBody = z.object({ type: z.enum(AdjustmentType).default('OTHER'), delta: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Enter a quantity'), reason: z.string().trim().min(3).max(300) });
// Inventory -----------------------------------------------------------------------------------
adminRoutes.post('/variants/:id/stock-adjustments', requirePermission('inventory:write'), async (req, res) => {
  const id = idParam(req);
  const { delta, reason, type } = stockAdjustmentBody.parse(req.body);
  const onHand = await db.$transaction((tx) => adjustStock(tx, id, delta, reason, currentUser(req).id, type));
  ok(res, { onHand }, 'Stock updated');
});

export const thresholdBody = z.strictObject({ lowStockThreshold: z.number().int().min(0).max(10_000) });
adminRoutes.put('/variants/:id/threshold', requirePermission('inventory:write'), async (req, res) => {
  const [variantId, data] = [idParam(req), thresholdBody.parse(req.body)];
  await db.$transaction(async (tx) => {
    await audit(tx, req, 'STOCK_THRESHOLD', 'ProductVariant', variantId, await tx.inventory.findUnique({ where: { variantId } }), data);
    await tx.inventory.update({ where: { variantId }, data });
  });
  ok(res, data, 'Saved');
});

adminRoutes.get('/variants/:id/stock-movements', requirePermission('inventory:read'), async (req, res) => {
  const rows = await db.stockMovement.findMany({ where: { variantId: idParam(req) }, orderBy: { createdAt: 'desc' }, take: 100 });
  const names = await staffNames(rows.map((r) => r.actorId));
  ok(res, rows.map((r) => ({ ...r, actorName: r.actorId ? (names.get(r.actorId) ?? 'Unknown') : 'System' })));
});

// Orders --------------------------------------------------------------------------------------
const orderInclude = { items: true, history: { orderBy: { createdAt: 'asc' } }, invoice: true, reservations: true, shipment: true, requests: { include: { items: true } } } satisfies Prisma.OrderInclude;

adminRoutes.get('/orders', requirePermission('orders:read'), async (req, res) => {
  const q = pageQuery.extend({
    search: z.string().trim().max(100).optional(), status: z.enum(OrderStatus).optional(), financial: z.enum(FinancialStatus).optional(), fulfilment: z.enum(FulfillmentStatus).optional(), emirate: z.enum(Emirate).optional(),
    from: z.iso.date().optional(), to: z.iso.date().optional(),
  }).parse(req.query);
  const contains = { contains: q.search ?? '', mode: 'insensitive' as const };
  const where: Prisma.OrderWhereInput = {
    ...(q.status && { status: q.status }),
    ...(q.emirate && { emirate: q.emirate }), ...(q.financial && { financialStatus: q.financial }), ...(q.fulfilment && { fulfillmentStatus: q.fulfilment }),
    ...((q.from || q.to) && { createdAt: { ...(q.from && { gte: new Date(`${q.from}T00:00:00+04:00`) }), ...(q.to && { lte: new Date(`${q.to}T23:59:59.999+04:00`) }) } }),
    ...(q.search && { OR: [{ reference: contains }, { customerName: contains }, { customerEmail: contains }, { customerPhone: contains }] }),
  };
  const [rows, total] = await Promise.all([
    db.order.findMany({ where, include: { items: true }, omit: { requestHash: true, idempotencyKey: true }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
    db.order.count({ where }),
  ]);
  paginated(res, rows, total, q);
});

adminRoutes.get('/orders/:id', requirePermission('orders:read'), async (req, res) => {
  const order = await db.order.findUnique({ where: { id: idParam(req) }, include: orderInclude, omit: { requestHash: true, idempotencyKey: true } });
  if (!order) throw notFound('Order');
  const names = await staffNames(order.history.map((h) => h.actorId));
  ok(res, { ...order, history: order.history.map((h) => ({ ...h, actorName: h.actorId ? (names.get(h.actorId) ?? 'Unknown') : 'System or guest' })) });
});

// EXPIRED is set by the system only, and there is deliberately no way to change the financial status.
const manualStatus = z.enum(['PENDING', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'CANCELLED']);
export const orderStatusBody = z.strictObject({ status: manualStatus, reason: z.string().trim().max(500).optional() });
adminRoutes.post('/orders/:id/status', requirePermission('orders:write'), async (req, res) => {
  const { status, reason } = orderStatusBody.parse(req.body);
  if (status === 'CANCELLED' && !reason) throw badRequest('REASON_REQUIRED', 'Please give a reason for cancelling');
  const { id, status: updated } = await db.$transaction((tx) => changeOrderStatus(tx, idParam(req), status, currentUser(req).id, reason));
  ok(res, { id, status: updated }, 'Order updated');
});

export const orderNoteBody = z.strictObject({ internalNotes: z.string().trim().max(5000).nullable() });
adminRoutes.patch('/orders/:id', requirePermission('orders:write'), async (req, res) => {
  const { internalNotes } = orderNoteBody.parse(req.body);
  await db.order.update({ where: { id: idParam(req) }, data: { internalNotes } });
  ok(res, { internalNotes }, 'Note saved');
});

const short = z.string().trim().min(1).max(80).optional();
const shipmentFields = { trackingNumber: short, trackingUrl: z.url({ protocol: /^https$/ }).optional(), courierReference: short, estimatedDelivery: z.iso.date().optional(), notes: z.string().trim().max(500).optional() };
export const fulfilmentBody = z.strictObject({
  status: z.enum(FulfillmentStatus), courier: short, ...shipmentFields, reason: z.string().trim().max(500).optional(), restock: z.boolean().optional(),
});
adminRoutes.post('/orders/:id/fulfilment', requirePermission('orders:write'), async (req, res) => {
  const input = fulfilmentBody.parse(req.body);
  const { id, fulfillmentStatus } = await db.$transaction((tx) => changeFulfilment(tx, idParam(req), input, currentUser(req).id));
  ok(res, { id, fulfillmentStatus }, 'Delivery updated');
});

/** Corrects tracking details after the parcel left; missing fields are cleared. */
export const shipmentBody = z.strictObject({ courier: z.string().trim().min(1).max(80), ...shipmentFields });
adminRoutes.put('/orders/:id/shipment', requirePermission('orders:write'), async (req, res) => {
  const [orderId, input] = [idParam(req), shipmentBody.parse(req.body)];
  ok(res, await db.$transaction(async (tx) => {
    await audit(tx, req, 'SHIPMENT_UPDATE', 'Order', orderId, await tx.shipment.findUnique({ where: { orderId } }), input);
    return tx.shipment.update({ where: { orderId }, data: { courier: input.courier, ...shipmentData(input) } });
  }), 'Tracking saved');
});

/** Without a choice, a document is in the language the customer ordered in. */
const documentLanguage = z.enum(['en', 'ar']).optional();
adminRoutes.get('/orders/:id/documents/:kind', requirePermission('orders:read'), async (req, res) => {
  const kind = z.enum(['summary', 'packing-slip', 'invoice']).parse(req.params['kind']);
  const { filename, pdf } = await orderDocument(idParam(req), kind, documentLanguage.parse(req.query['lang']));
  res.attachment(filename).type('application/pdf').send(pdf);
});

// Settings and delivery -----------------------------------------------------------------------
const settingKey = z.enum(Object.keys(settingSchemas) as [SettingKey, ...SettingKey[]]);
adminRoutes.get('/settings/:key', requirePermission('settings:read'), async (req, res) => ok(res, await getSetting(settingKey.parse(req.params['key']))));
adminRoutes.put('/settings/:key', requirePermission('settings:write'), async (req, res) => {
  const key = settingKey.parse(req.params['key']);
  const value = settingSchemas[key].parse(req.body);
  await db.$transaction(async (tx) => {
    await audit(tx, req, 'SETTING_UPDATE', 'StoreSetting', key, await getSetting(key, tx), value);
    await tx.storeSetting.upsert({ where: { key }, create: { key, value, updatedBy: currentUser(req).id }, update: { value, updatedBy: currentUser(req).id } });
  });
  ok(res, value, 'Settings saved');
});

const fils = z.number().int().min(0).max(10_000_000).nullable();
export const zoneSchema = z
  .strictObject({ enabled: z.boolean(), standardFils: fils, expressFils: fils, freeThresholdFils: z.number().int().min(1).nullable(), minDays: z.number().int().min(0).max(60).nullable(), maxDays: z.number().int().min(0).max(60).nullable(),
    minSubtotalFils: z.number().int().min(1).nullable().default(null), restrictionsEn: text.default(null), restrictionsAr: text.default(null) })
  .refine((z) => z.minDays === null || z.maxDays === null || z.minDays <= z.maxDays, 'The longest delivery time must not be shorter than the shortest')
  .refine((z) => !z.enabled || z.standardFils !== null, 'Set a delivery charge before enabling this emirate');

adminRoutes.get('/shipping-zones', requirePermission('settings:read'), async (_req, res) => ok(res, await db.shippingZone.findMany({ orderBy: { emirate: 'asc' } })));
adminRoutes.put('/shipping-zones/:emirate', requirePermission('settings:write'), async (req, res) => {
  const emirate = z.enum(Emirate).parse(req.params['emirate']);
  const data = zoneSchema.parse(req.body);
  const zone = await db.$transaction(async (tx) => {
    await audit(tx, req, 'SHIPPING_UPDATE', 'ShippingZone', emirate, await tx.shippingZone.findUnique({ where: { emirate } }), data);
    return tx.shippingZone.upsert({ where: { emirate }, create: { emirate, ...data }, update: data });
  });
  ok(res, zone, 'Delivery settings saved');
});
