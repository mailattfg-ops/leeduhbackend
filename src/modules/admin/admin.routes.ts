import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.ts';
import { badRequest, forbidden, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { Emirate, FulfillmentStatus, OrderStatus, ProductStatus } from '../../generated/prisma/enums.ts';
import { currentUser, requirePermission } from '../auth/session.ts';
import { productInclude } from '../catalog/catalog.service.ts';
import { adjustStock } from '../inventory/inventory.service.ts';
import { orderDocument } from '../documents/documents.service.ts';
import { changeFulfilment } from '../orders/fulfilment.service.ts';
import { changeOrderStatus } from '../orders/order.service.ts';
import { getSetting, settingSchemas, type SettingKey } from '../settings/settings.service.ts';

import { catalogAdmin } from './catalog.admin.ts';
import { customersAdmin } from './customers.admin.ts';
import { insightsAdmin } from './insights.admin.ts';
import { marketingAdmin } from './marketing.admin.ts';

export const adminRoutes = Router();
adminRoutes.use((req, _res, next) => {
  // Staff only from here on; each route then checks its own permission.
  if (!currentUser(req).permissions.length) throw forbidden();
  next();
});
adminRoutes.use(catalogAdmin, marketingAdmin, customersAdmin, insightsAdmin);

// Products ------------------------------------------------------------------------------------
adminRoutes.get('/products', requirePermission('products:read'), async (req, res) => {
  const q = pageQuery.extend({ search: z.string().trim().max(100).optional(), status: z.enum(ProductStatus).optional() }).parse(req.query);
  const where: Prisma.ProductWhereInput = {
    ...(q.status && { status: q.status }),
    ...(q.search && { OR: [{ nameEn: { contains: q.search, mode: 'insensitive' } }, { nameAr: { contains: q.search } }, { variants: { some: { sku: { contains: q.search, mode: 'insensitive' } } } }] }),
  };
  const [rows, total] = await Promise.all([
    db.product.findMany({ where, include: productInclude, orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
    db.product.count({ where }),
  ]);
  paginated(res, rows, total, q);
});

const text = z.string().trim().max(5000).nullable();
export const productPatch = z.strictObject({
  nameEn: z.string().trim().min(1).max(160), nameAr: text, subtitleEn: text, subtitleAr: text, descriptionEn: text, descriptionAr: text,
  familyEn: text, familyAr: text, topNotesEn: text, topNotesAr: text, heartNotesEn: text, heartNotesAr: text, baseNotesEn: text, baseNotesAr: text,
  badgeEn: text, badgeAr: text, featured: z.boolean(), color: text, highlight: text, sortOrder: z.number().int().min(0), status: z.enum(ProductStatus), seoTitle: text, seoDescription: text,
}).partial();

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

export const stockAdjustmentBody = z.object({ delta: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, 'Enter a quantity'), reason: z.string().trim().min(3).max(300) });
// Inventory -----------------------------------------------------------------------------------
adminRoutes.post('/variants/:id/stock-adjustments', requirePermission('inventory:write'), async (req, res) => {
  const id = idParam(req);
  const { delta, reason } = stockAdjustmentBody.parse(req.body);
  const onHand = await db.$transaction((tx) => adjustStock(tx, id, delta, reason, currentUser(req).id));
  ok(res, { onHand }, 'Stock updated');
});

adminRoutes.get('/variants/:id/stock-movements', requirePermission('inventory:read'), async (req, res) =>
  ok(res, await db.stockMovement.findMany({ where: { variantId: idParam(req) }, orderBy: { createdAt: 'desc' }, take: 100 })),
);

// Orders --------------------------------------------------------------------------------------
const orderInclude = { items: true, history: { orderBy: { createdAt: 'asc' } }, reservations: true, shipment: true, requests: true } satisfies Prisma.OrderInclude;

adminRoutes.get('/orders', requirePermission('orders:read'), async (req, res) => {
  const q = pageQuery.extend({
    search: z.string().trim().max(100).optional(), status: z.enum(OrderStatus).optional(), emirate: z.enum(Emirate).optional(),
    from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  }).parse(req.query);
  const contains = { contains: q.search ?? '', mode: 'insensitive' as const };
  const where: Prisma.OrderWhereInput = {
    ...(q.status && { status: q.status }),
    ...(q.emirate && { emirate: q.emirate }),
    ...((q.from || q.to) && { createdAt: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } }),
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
  ok(res, order);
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

export const fulfilmentBody = z.strictObject({
  status: z.enum(FulfillmentStatus), courier: z.string().trim().min(1).max(80).optional(), trackingNumber: z.string().trim().min(1).max(80).optional(),
  trackingUrl: z.url({ protocol: /^https$/ }).optional(), reason: z.string().trim().max(500).optional(), restock: z.boolean().optional(),
});
adminRoutes.post('/orders/:id/fulfilment', requirePermission('orders:write'), async (req, res) => {
  const input = fulfilmentBody.parse(req.body);
  const { id, fulfillmentStatus } = await db.$transaction((tx) => changeFulfilment(tx, idParam(req), input, currentUser(req).id));
  ok(res, { id, fulfillmentStatus }, 'Delivery updated');
});

adminRoutes.get('/orders/:id/documents/:kind', requirePermission('orders:read'), async (req, res) => {
  const kind = z.enum(['summary', 'packing-slip', 'invoice']).parse(req.params['kind']);
  const { filename, pdf } = await orderDocument(idParam(req), kind);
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
  .strictObject({ enabled: z.boolean(), standardFils: fils, expressFils: fils, freeThresholdFils: z.number().int().min(1).nullable(), minDays: z.number().int().min(0).max(60).nullable(), maxDays: z.number().int().min(0).max(60).nullable() })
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
