import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.ts';
import { toCsv } from '../../common/csv.ts';
import { badRequest, conflict } from '../../common/errors.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db, type Tx } from '../../config/database.ts';
import type { Offer } from '../../generated/prisma/client.ts';
import { CouponType, OfferScope, ReviewStatus } from '../../generated/prisma/enums.ts';
import { env } from '../../config/env.ts';
import { photoUrl } from '../media/photos.ts';
import { requirePermission } from '../auth/session.ts';

export const marketingAdmin = Router();
const [read, write] = [requirePermission('marketing:read'), requirePermission('marketing:write')];
const optionalText = z.string().trim().max(2000).nullable();
const when = z.coerce.date().nullable();
const inOrder = (v: { startsAt: Date | null; endsAt: Date | null }) => !v.startsAt || !v.endsAt || v.startsAt < v.endsAt;
const ORDER_MESSAGE = 'The end must be after the start';

// Coupons -------------------------------------------------------------------------------------
export const couponBody = z
  .strictObject({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/, 'Use letters, numbers and hyphens'), description: optionalText.default(null), type: z.enum(CouponType), value: z.number().int().min(0).max(100_000_000),
    maxDiscountFils: z.number().int().min(1).nullable().default(null), productIds: z.array(z.uuid()).max(200).default([]), categoryIds: z.array(z.uuid()).max(50).default([]),
    minSubtotalFils: z.number().int().min(0), maxUses: z.number().int().min(1).nullable(), maxPerCustomer: z.number().int().min(1).nullable(), combinesWithOffers: z.boolean(), startsAt: when, endsAt: when, active: z.boolean(),
  })
  .refine((c) => c.type !== 'PERCENT' || c.value <= 100, { path: ['value'], message: 'A percentage cannot be above 100' })
  .refine((c) => (c.type === 'FREE_DELIVERY') === (c.value === 0), { path: ['value'], message: 'Enter a value; free delivery has none' })
  .refine(inOrder, { path: ['endsAt'], message: ORDER_MESSAGE });

marketingAdmin.get('/coupons', read, async (_req, res) => {
  const coupons = await db.coupon.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { redemptions: { where: { releasedAt: null } } } } } });
  ok(res, coupons.map(({ _count, ...c }) => ({ ...c, uses: _count.redemptions })));
});
marketingAdmin.post('/coupons', write, async (req, res) => {
  const data = couponBody.parse(req.body);
  ok(res, await db.$transaction(async (tx) => { const c = await tx.coupon.create({ data }); await audit(tx, req, 'COUPON_CREATE', 'Coupon', c.id, undefined, data); return c; }), 'Coupon saved', 201);
});
marketingAdmin.put('/coupons/:id', write, async (req, res) => {
  const [id, data] = [idParam(req), couponBody.parse(req.body)];
  ok(res, await db.$transaction(async (tx) => { await audit(tx, req, 'COUPON_UPDATE', 'Coupon', id, await tx.coupon.findUnique({ where: { id } }), data); return tx.coupon.update({ where: { id }, data }); }), 'Coupon saved');
});
marketingAdmin.delete('/coupons/:id', write, async (req, res) => {
  const id = idParam(req);
  if (await db.couponRedemption.count({ where: { couponId: id } })) throw conflict('IN_USE', 'This code was used in orders. Switch it off instead.');
  await db.$transaction(async (tx) => { await audit(tx, req, 'COUPON_DELETE', 'Coupon', id, await tx.coupon.delete({ where: { id } })); });
  ok(res, null, 'Coupon deleted');
});

// Offers --------------------------------------------------------------------------------------
export const offerBody = z
  .strictObject({ nameEn: z.string().trim().min(1).max(120), nameAr: z.string().trim().max(120).nullable(), percentOff: z.number().int().min(1).max(90), scope: z.enum(OfferScope), targetId: z.uuid().nullable(), startsAt: when, endsAt: when, active: z.boolean() })
  .refine((o) => (o.scope === 'ALL') === (o.targetId === null), { path: ['targetId'], message: 'Choose what the offer applies to' })
  .refine(inOrder, { path: ['endsAt'], message: ORDER_MESSAGE });

async function checkTarget(tx: Tx, { scope, targetId }: Pick<Offer, 'scope' | 'targetId'>) {
  if (!targetId) return;
  const where = { where: { id: targetId } };
  const count = scope === 'PRODUCT' ? await tx.product.count(where) : scope === 'CATEGORY' ? await tx.category.count(where) : await tx.collection.count(where);
  if (!count) throw badRequest('INVALID_TARGET', 'Choose what the offer applies to');
}
marketingAdmin.get('/offers', read, async (_req, res) => ok(res, await db.offer.findMany({ orderBy: { createdAt: 'desc' } })));
marketingAdmin.post('/offers', write, async (req, res) => {
  const data = offerBody.parse(req.body);
  ok(res, await db.$transaction(async (tx) => { await checkTarget(tx, data); const o = await tx.offer.create({ data }); await audit(tx, req, 'OFFER_CREATE', 'Offer', o.id, undefined, data); return o; }), 'Offer saved', 201);
});
marketingAdmin.put('/offers/:id', write, async (req, res) => {
  const [id, data] = [idParam(req), offerBody.parse(req.body)];
  ok(res, await db.$transaction(async (tx) => { await checkTarget(tx, data); await audit(tx, req, 'OFFER_UPDATE', 'Offer', id, await tx.offer.findUnique({ where: { id } }), data); return tx.offer.update({ where: { id }, data }); }), 'Offer saved');
});
marketingAdmin.delete('/offers/:id', write, async (req, res) => {
  const id = idParam(req);
  await db.$transaction(async (tx) => { await audit(tx, req, 'OFFER_DELETE', 'Offer', id, await tx.offer.delete({ where: { id } })); });
  ok(res, null, 'Offer deleted');
});

// Bundles -------------------------------------------------------------------------------------
export const bundleBody = z.strictObject({
  slug: z.string().trim().max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens'), nameEn: z.string().trim().min(1).max(120), nameAr: z.string().trim().max(120).nullable(), descriptionEn: optionalText, descriptionAr: optionalText,
  imageId: z.uuid().nullable().default(null), startsAt: when.default(null), endsAt: when.default(null), discountFils: z.number().int().min(1), chooseCount: z.number().int().min(1).max(12).nullable().default(null), sortOrder: z.number().int().min(0), active: z.boolean(), items: z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().min(1).max(20) })).min(1).max(30),
}).refine(inOrder, { path: ['endsAt'], message: ORDER_MESSAGE }).refine((b) => b.chooseCount === null || b.chooseCount < b.items.length, { path: ['chooseCount'], message: 'List more items than the customer picks' });
async function checkBundle(tx: Tx, { items, discountFils, chooseCount }: z.infer<typeof bundleBody>) {
  const variants = await tx.productVariant.findMany({ where: { id: { in: items.map((i) => i.variantId) } } });
  if (variants.length !== items.length) throw badRequest('INVALID_ITEMS', 'Choose each product size once');
  const values = items.map((i) => (variants.find((v) => v.id === i.variantId)?.priceFils ?? 0) * i.quantity).toSorted((a, b) => a - b);
  const value = values.slice(0, chooseCount ?? values.length).reduce((sum, v) => sum + v, 0);
  if (discountFils >= value) throw badRequest('INVALID_DISCOUNT', 'The saving must be smaller than the value of the set');
}
const bundleInclude = { image: true, items: { include: { variant: { select: { id: true, labelEn: true, sku: true, priceFils: true, product: { select: { nameEn: true } } } } } } } as const;
marketingAdmin.get('/bundles', read, async (_req, res) => ok(res, await db.bundle.findMany({ include: bundleInclude, orderBy: { sortOrder: 'asc' } })));
marketingAdmin.post('/bundles', write, async (req, res) => {
  const body = bundleBody.parse(req.body);
  const { items, ...data } = body;
  ok(res, await db.$transaction(async (tx) => { await checkBundle(tx, body); const b = await tx.bundle.create({ data: { ...data, items: { create: items } }, include: bundleInclude }); await audit(tx, req, 'BUNDLE_CREATE', 'Bundle', b.id, undefined, body); return b; }), 'Set saved', 201);
});
marketingAdmin.put('/bundles/:id', write, async (req, res) => {
  const [id, body] = [idParam(req), bundleBody.parse(req.body)];
  const { items, ...data } = body;
  ok(res, await db.$transaction(async (tx) => {
    await checkBundle(tx, body);
    await audit(tx, req, 'BUNDLE_UPDATE', 'Bundle', id, await tx.bundle.findUnique({ where: { id }, include: { items: true } }), body);
    return tx.bundle.update({ where: { id }, data: { ...data, items: { deleteMany: {}, create: items } }, include: bundleInclude });
  }), 'Set saved');
});
marketingAdmin.delete('/bundles/:id', write, async (req, res) => {
  const id = idParam(req);
  await db.$transaction(async (tx) => { await audit(tx, req, 'BUNDLE_DELETE', 'Bundle', id, await tx.bundle.delete({ where: { id } })); });
  ok(res, null, 'Set deleted');
});

// Reviews -------------------------------------------------------------------------------------
marketingAdmin.get('/reviews', read, async (req, res) => {
  const q = pageQuery.extend({ status: z.enum(ReviewStatus).optional() }).parse(req.query);
  const where = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([
    db.review.findMany({ where, include: { product: { select: { nameEn: true } }, user: { select: { fullName: true } }, photos: { select: { id: true } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
    db.review.count({ where }),
  ]);
  paginated(res, rows.map((r) => ({ ...r, photos: r.photos.map((p) => photoUrl(p.id)) })), total, q);
});
export const reviewPatch = z.strictObject({ status: z.enum(ReviewStatus), storeReply: optionalText }).partial();
marketingAdmin.patch('/reviews/:id', write, async (req, res) => {
  const [id, data] = [idParam(req), reviewPatch.parse(req.body)];
  ok(res, await db.$transaction(async (tx) => { await audit(tx, req, 'REVIEW_UPDATE', 'Review', id, undefined, data); return tx.review.update({ where: { id }, data }); }), 'Review saved');
});

// Subscribers ---------------------------------------------------------------------------------
marketingAdmin.get('/subscribers', read, async (req, res) => {
  const q = pageQuery.parse(req.query);
  const [rows, total] = await Promise.all([db.subscriber.findMany({ omit: { unsubscribeToken: true }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.subscriber.count()]);
  paginated(res, rows, total, q);
});
marketingAdmin.get('/subscribers/export', requirePermission('customers:export'), async (req, res) => {
  const rows = await db.subscriber.findMany({ where: { unsubscribedAt: null }, orderBy: { createdAt: 'asc' } });
  await audit(db, req, 'SUBSCRIBER_EXPORT', 'Subscriber', 'all', undefined, { count: rows.length });
  res.attachment('subscribers.csv').type('text/csv').send(toCsv(['Email', 'Consent given', 'Source', 'Unsubscribe link'], rows.map((r) => [r.email, r.consentAt, r.source, `${env.FRONTEND_URL}/unsubscribe?token=${r.unsubscribeToken}`])));
});

// Content pages -------------------------------------------------------------------------------
export const pageBody = z.strictObject({ titleEn: z.string().trim().min(1).max(160), titleAr: z.string().trim().max(160).nullable(), bodyEn: z.string().trim().min(1).max(60_000), bodyAr: z.string().trim().max(60_000).nullable(), seoDescriptionEn: z.string().trim().max(300).nullable().default(null), seoDescriptionAr: z.string().trim().max(300).nullable().default(null), published: z.boolean() });
marketingAdmin.get('/pages', read, async (_req, res) => ok(res, await db.contentPage.findMany({ orderBy: { slug: 'asc' } })));
marketingAdmin.put('/pages/:slug', write, async (req, res) => {
  const slug = z.string().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).parse(req.params['slug']);
  const data = pageBody.parse(req.body);
  ok(res, await db.$transaction(async (tx) => {
    await audit(tx, req, 'PAGE_UPDATE', 'ContentPage', slug, await tx.contentPage.findUnique({ where: { slug } }), data);
    return tx.contentPage.upsert({ where: { slug }, create: { slug, ...data }, update: data });
  }), 'Page saved');
});
