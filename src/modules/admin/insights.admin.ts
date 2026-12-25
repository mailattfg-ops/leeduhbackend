import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.ts';
import { toCsv } from '../../common/csv.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { JobStatus } from '../../generated/prisma/enums.ts';
import { currentUser, requirePermission } from '../auth/session.ts';

export const insightsAdmin = Router();

const lowStock = (limit: number) => db.$queryRaw<{ sku: string; nameEn: string; labelEn: string; available: number; threshold: number }[]>`
  SELECT v."sku", p."nameEn", v."labelEn", i."onHand" - i."reserved" - i."allocated" AS available, i."lowStockThreshold" AS threshold
  FROM "Inventory" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId"
  WHERE v."active" AND p."status" = 'PUBLISHED' AND i."onHand" - i."reserved" - i."allocated" <= i."lowStockThreshold"
  ORDER BY available, p."nameEn", v."sortOrder" LIMIT ${limit}`;

/** Counts only what the signed-in person may see. */
insightsAdmin.get('/dashboard', async (req, res) => {
  const can = new Set(currentUser(req).permissions);
  const orders = can.has('orders:read');
  ok(res, {
    openOrders: orders ? await db.order.count({ where: { status: { in: ['REQUESTED', 'PENDING'] } } }) : null,
    confirmedOrders: orders ? await db.order.count({ where: { status: 'CONFIRMED' } }) : null,
    openRequests: orders ? await db.customerRequest.count({ where: { status: 'OPEN' } }) : null,
    unansweredMessages: can.has('support:read') ? await db.contactMessage.count({ where: { resolvedAt: null } }) : null,
    pendingReviews: can.has('marketing:read') ? await db.review.count({ where: { status: 'PENDING' } }) : null,
    lowStock: can.has('inventory:read') ? await lowStock(8) : null,
    recentOrders: orders ? await db.order.findMany({ select: { id: true, reference: true, customerName: true, totalFils: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 6 }) : null,
  });
});

const reportQuery = z.object({ from: z.iso.date(), to: z.iso.date(), format: z.enum(['json', 'csv']).default('json') }).refine((r) => r.from <= r.to, 'The end must not be before the start').refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 366 * 86_400_000, 'Choose at most one year');
/** Dates are whole days in Dubai. Requested value is not revenue: only paid orders count as sales. */
insightsAdmin.get('/reports/sales', requirePermission('reports:read'), async (req, res) => {
  const { from, to, format } = reportQuery.parse(req.query);
  const [days, products, emirates] = await Promise.all([
    db.$queryRaw<{ day: string; orders: number; requestedFils: number; paidOrders: number; paidFils: number }[]>`
      SELECT to_char("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dubai', 'YYYY-MM-DD') AS day, count(*)::int AS orders, sum("totalFils")::float8 AS "requestedFils",
        count(*) FILTER (WHERE "financialStatus" = 'PAID')::int AS "paidOrders", coalesce(sum("totalFils") FILTER (WHERE "financialStatus" = 'PAID'), 0)::float8 AS "paidFils"
      FROM "Order" WHERE ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dubai')::date BETWEEN ${from}::date AND ${to}::date AND "status" NOT IN ('CANCELLED', 'EXPIRED') GROUP BY 1 ORDER BY 1`,
    db.$queryRaw<{ sku: string; nameEn: string; variantLabel: string; quantity: number; valueFils: number }[]>`
      SELECT i."sku", max(i."nameEn") AS "nameEn", max(i."variantLabel") AS "variantLabel", sum(i."quantity")::int AS quantity, sum(i."lineTotalFils")::float8 AS "valueFils"
      FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
      WHERE (o."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dubai')::date BETWEEN ${from}::date AND ${to}::date AND o."status" NOT IN ('CANCELLED', 'EXPIRED') GROUP BY 1 ORDER BY quantity DESC, 1 LIMIT 20`,
    db.$queryRaw<{ emirate: string; orders: number }[]>`
      SELECT "emirate"::text AS emirate, count(*)::int AS orders FROM "Order"
      WHERE ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dubai')::date BETWEEN ${from}::date AND ${to}::date AND "status" NOT IN ('CANCELLED', 'EXPIRED') GROUP BY 1 ORDER BY orders DESC`,
  ]);
  if (format === 'json') return void ok(res, { days, products, emirates, lowStock: await lowStock(100) });
  res.attachment(`orders-${from}-${to}.csv`).type('text/csv').send(toCsv(['Day', 'Orders', 'Requested value (AED)', 'Paid orders', 'Paid sales (AED)'], days.map((d) => [d.day, d.orders, d.requestedFils / 100, d.paidOrders, d.paidFils / 100])));
});

insightsAdmin.get('/audit-logs', requirePermission('audit:read'), async (req, res) => {
  const q = pageQuery.extend({ entity: z.string().max(60).optional() }).parse(req.query);
  const where = q.entity ? { entity: q.entity } : {};
  const [rows, total] = await Promise.all([db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.auditLog.count({ where })]);
  const actors = new Map((await db.userProfile.findMany({ where: { id: { in: rows.flatMap((r) => r.actorId ?? []) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  paginated(res, rows.map((r) => ({ ...r, actorName: r.actorId ? (actors.get(r.actorId) ?? 'Unknown') : 'System' })), total, q);
});

// Emails and backup ---------------------------------------------------------------------------
insightsAdmin.get('/emails', requirePermission('settings:read'), async (req, res) => {
  const q = pageQuery.extend({ status: z.enum(JobStatus).optional() }).parse(req.query);
  const where = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([db.notificationJob.findMany({ where, omit: { payload: true, dedupeKey: true }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.notificationJob.count({ where })]);
  paginated(res, rows, total, q);
});
insightsAdmin.post('/emails/:id/retry', requirePermission('settings:write'), async (req, res) => {
  const { count } = await db.notificationJob.updateMany({ where: { id: idParam(req), status: 'FAILED' }, data: { status: 'PENDING', attempts: 0, nextRunAt: new Date() } });
  ok(res, { queued: count }, 'Email queued again');
});
insightsAdmin.get('/system', requirePermission('settings:read'), async (_req, res) => ok(res, { emailDriver: env.EMAIL_DRIVER, orderRequestsEnabled: env.ORDER_REQUESTS_ENABLED, googleSignIn: env.GOOGLE_AUTH_ENABLED, storageDriver: env.STORAGE_DRIVER, pendingEmails: await db.notificationJob.count({ where: { status: 'PENDING' } }), failedEmails: await db.notificationJob.count({ where: { status: 'FAILED' } }) }));
/** A readable copy of the shop's own content. Full database backups are made by the database host. */
insightsAdmin.get('/backup/catalogue', requirePermission('settings:write'), async (req, res) => {
  const data = {
    exportedAt: new Date(), categories: await db.category.findMany(), collections: await db.collection.findMany(),
    products: await db.product.findMany({ include: { variants: { include: { inventory: true } }, images: { include: { media: true } }, collections: true } }),
    bundles: await db.bundle.findMany({ include: { items: true } }), offers: await db.offer.findMany(), coupons: await db.coupon.findMany(), pages: await db.contentPage.findMany(),
    settings: await db.storeSetting.findMany(), shippingZones: await db.shippingZone.findMany(),
  };
  await audit(db, req, 'BACKUP_EXPORT', 'Catalogue', 'all');
  res.attachment(`leeduh-catalogue-${data.exportedAt.toISOString().slice(0, 10)}.json`).json(data);
});
