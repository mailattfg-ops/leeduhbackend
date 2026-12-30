import { raw, Router } from 'express';
import { z } from 'zod';
import { audit, staffNames } from '../../common/audit.ts';
import { toCsv } from '../../common/csv.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import { Emirate, JobStatus, OrderStatus } from '../../generated/prisma/enums.ts';
import type { Permission } from '../auth/permissions.ts';
import { currentUser, requirePermission } from '../auth/session.ts';
import { restoreCatalogue } from './restore.ts';

export const insightsAdmin = Router();

const lowStock = (limit: number) => db.$queryRaw<{ sku: string; nameEn: string; labelEn: string; available: number; threshold: number }[]>`
  SELECT v."sku", p."nameEn", v."labelEn", i."onHand" - i."reserved" - i."allocated" AS available, i."lowStockThreshold" AS threshold
  FROM "Inventory" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId"
  WHERE v."active" AND p."status" = 'PUBLISHED' AND i."onHand" - i."reserved" - i."allocated" <= i."lowStockThreshold"
  ORDER BY available, p."nameEn", v."sortOrder" LIMIT ${limit}`;

const DAY = 24 * 3_600_000;
/** Counts only what the signed-in person may see; everything else is null. */
insightsAdmin.get('/dashboard', async (req, res) => {
  const can = new Set(currentUser(req).permissions);
  const see = <T>(permission: Permission, read: () => Promise<T>) => (can.has(permission) ? read() : null);
  const since = new Date(Date.now() - 30 * DAY);
  const [ordersByStatus, delivered, last30Days, popularProducts, recentOrders, openRequests, unansweredMessages, unreadMessages, pendingReviews, subscribers, low, outOfStock, products, customers, recentActivity] = await Promise.all([
    see('orders:read', async () => Object.fromEntries((await db.order.groupBy({ by: ['status'], _count: true })).map((g) => [g.status, g._count])) as Partial<Record<OrderStatus, number>>),
    see('orders:read', () => db.order.count({ where: { fulfillmentStatus: 'DELIVERED' } })),
    see('orders:read', async () => {
      const recent = { createdAt: { gte: since }, status: { notIn: ['CANCELLED' as const, 'EXPIRED' as const] } };
      const [requested, paid] = await Promise.all([db.order.aggregate({ where: recent, _sum: { totalFils: true }, _count: true }), db.order.aggregate({ where: { ...recent, financialStatus: 'PAID' }, _sum: { totalFils: true } })]);
      return { orders: requested._count, requestedFils: requested._sum.totalFils ?? 0, paidFils: paid._sum.totalFils ?? 0 };
    }),
    see('orders:read', () => db.$queryRaw<{ nameEn: string; quantity: number }[]>`
      SELECT max(i."nameEn") AS "nameEn", sum(i."quantity")::int AS quantity FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" JOIN "ProductVariant" v ON v.id = i."variantId"
      WHERE o."createdAt" >= ${since} AND o."status" NOT IN ('CANCELLED', 'EXPIRED') GROUP BY v."productId" ORDER BY quantity DESC, 1 LIMIT 5`),
    see('orders:read', () => db.order.findMany({ select: { id: true, reference: true, customerName: true, totalFils: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 6 })),
    see('orders:read', () => db.customerRequest.count({ where: { status: { in: ['REQUESTED', 'UNDER_REVIEW'] } } })),
    see('support:read', () => db.contactMessage.count({ where: { resolvedAt: null } })),
    see('support:read', () => db.contactMessage.count({ where: { readAt: null } })),
    see('marketing:read', () => db.review.count({ where: { status: 'PENDING' } })),
    see('marketing:read', () => db.subscriber.count({ where: { unsubscribedAt: null } })),
    see('inventory:read', () => lowStock(8)),
    see('inventory:read', async () => (await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "Inventory" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId"
      WHERE v."active" AND p."status" = 'PUBLISHED' AND i."onHand" - i."reserved" - i."allocated" <= 0`)[0]?.n ?? 0),
    see('products:read', async () => ({ total: await db.product.count(), published: await db.product.count({ where: { status: 'PUBLISHED' } }) })),
    see('customers:read', () => db.userProfile.count({ where: { roles: { none: {} } } })),
    see('audit:read', async () => {
      const rows = await db.auditLog.findMany({ select: { id: true, action: true, entity: true, actorId: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 6 });
      const names = await staffNames(rows.map((r) => r.actorId));
      return rows.map(({ actorId, ...r }) => ({ ...r, actorName: actorId ? (names.get(actorId) ?? 'Unknown') : 'System' }));
    }),
  ]);
  ok(res, { ordersByStatus, delivered, last30Days, popularProducts, recentOrders, openRequests, unansweredMessages, unreadMessages, pendingReviews, subscribers, lowStock: low, outOfStock, products, customers, recentActivity });
});

const REPORT_TABLES = ['days', 'products', 'emirates', 'statuses', 'requests', 'coupons', 'people', 'lowStock'] as const;
const reportQuery = z.object({
  from: z.iso.date(), to: z.iso.date(), csv: z.enum(REPORT_TABLES).optional(),
  emirate: z.enum(Emirate).optional(), status: z.enum(OrderStatus).optional(), product: z.uuid().optional(), category: z.uuid().optional(),
}).refine((r) => r.from <= r.to, 'The end must not be before the start').refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 366 * DAY, 'Choose at most one year');

/** Whole days in Dubai. Columns are UTC without a zone. */
const inDubai = (column: string) => Prisma.raw(`(${column} AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dubai')`);

/** Requested value is not revenue: only paid orders count as sales. Cancelled and expired orders appear only under statuses, or when asked for. */
insightsAdmin.get('/reports/sales', requirePermission('reports:read'), async (req, res) => {
  const { from, to, csv, emirate, status, product, category } = reportQuery.parse(req.query);
  const between = (column: string) => Prisma.sql`${inDubai(column)}::date BETWEEN ${from}::date AND ${to}::date`;
  const line = Prisma.sql`${product ? Prisma.sql`AND v."productId" = ${product}::uuid` : Prisma.empty} ${category ? Prisma.sql`AND p."categoryId" = ${category}::uuid` : Prisma.empty}`;
  const matching = Prisma.sql`${between('o."createdAt"')} ${emirate ? Prisma.sql`AND o."emirate"::text = ${emirate}` : Prisma.empty}
    ${product || category ? Prisma.sql`AND EXISTS (SELECT 1 FROM "OrderItem" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId" WHERE i."orderId" = o.id ${line})` : Prisma.empty}`;
  const orders = Prisma.sql`${matching} AND ${status ? Prisma.sql`o."status"::text = ${status}` : Prisma.sql`o."status" NOT IN ('CANCELLED', 'EXPIRED')`}`;

  const [days, products, emirates, statuses, requests, coupons, people] = await Promise.all([
    db.$queryRaw<{ day: string; orders: number; requestedFils: number; paidOrders: number; paidFils: number }[]>`
      SELECT to_char(${inDubai('o."createdAt"')}, 'YYYY-MM-DD') AS day, count(*)::int AS orders, sum(o."totalFils")::float8 AS "requestedFils",
        count(*) FILTER (WHERE o."financialStatus" = 'PAID')::int AS "paidOrders", coalesce(sum(o."totalFils") FILTER (WHERE o."financialStatus" = 'PAID'), 0)::float8 AS "paidFils"
      FROM "Order" o WHERE ${orders} GROUP BY 1 ORDER BY 1`,
    db.$queryRaw<{ sku: string; nameEn: string; variantLabel: string; quantity: number; valueFils: number }[]>`
      SELECT i."sku", max(i."nameEn") AS "nameEn", max(i."variantLabel") AS "variantLabel", sum(i."quantity")::int AS quantity, sum(i."lineTotalFils")::float8 AS "valueFils"
      FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId"
      WHERE ${orders} ${line} GROUP BY 1 ORDER BY quantity DESC, 1 LIMIT 100`,
    db.$queryRaw<{ emirate: string; orders: number }[]>`SELECT o."emirate"::text AS emirate, count(*)::int AS orders FROM "Order" o WHERE ${orders} GROUP BY 1 ORDER BY orders DESC, 1`,
    db.$queryRaw<{ status: string; orders: number; valueFils: number }[]>`SELECT o."status"::text AS status, count(*)::int AS orders, sum(o."totalFils")::float8 AS "valueFils" FROM "Order" o WHERE ${matching} GROUP BY 1 ORDER BY orders DESC, 1`,
    db.$queryRaw<{ type: string; status: string; count: number }[]>`
      SELECT r."type"::text AS type, r."status"::text AS status, count(*)::int AS count FROM "CustomerRequest" r JOIN "Order" o ON o.id = r."orderId" WHERE ${matching} GROUP BY 1, 2 ORDER BY 1, 2`,
    db.$queryRaw<{ code: string; orders: number; discountFils: number }[]>`
      SELECT o."couponCode" AS code, count(*)::int AS orders, coalesce(sum((SELECT sum((d->>'amountFils')::int) FROM jsonb_array_elements(o."discounts") d WHERE d->>'kind' = 'COUPON')), 0)::float8 AS "discountFils"
      FROM "Order" o WHERE ${orders} AND o."couponCode" IS NOT NULL GROUP BY 1 ORDER BY orders DESC, 1`,
    db.$queryRaw<{ day: string; registrations: number; subscribers: number }[]>`
      SELECT to_char(at, 'YYYY-MM-DD') AS day, count(*) FILTER (WHERE kind = 'user')::int AS registrations, count(*) FILTER (WHERE kind = 'subscriber')::int AS subscribers FROM (
        SELECT 'user' AS kind, ${inDubai('u."createdAt"')} AS at FROM "UserProfile" u WHERE ${between('u."createdAt"')}
        UNION ALL SELECT 'subscriber', ${inDubai('s."createdAt"')} FROM "Subscriber" s WHERE ${between('s."createdAt"')}
      ) x GROUP BY 1 ORDER BY 1`,
  ]);
  const low = await lowStock(500);
  if (!csv) return void ok(res, { days, products, emirates, statuses, requests, coupons, people, lowStock: low });
  const tables: Record<(typeof REPORT_TABLES)[number], [string[], unknown[][]]> = {
    days: [['Day', 'Orders', 'Requested value (AED)', 'Paid orders', 'Paid sales (AED)'], days.map((d) => [d.day, d.orders, d.requestedFils / 100, d.paidOrders, d.paidFils / 100])],
    products: [['SKU', 'Product', 'Size', 'Units', 'Value before discounts (AED)'], products.map((p) => [p.sku, p.nameEn, p.variantLabel, p.quantity, p.valueFils / 100])],
    emirates: [['Emirate', 'Orders'], emirates.map((e) => [e.emirate, e.orders])],
    statuses: [['Status', 'Orders', 'Value (AED)'], statuses.map((s) => [s.status, s.orders, s.valueFils / 100])],
    requests: [['Type', 'Status', 'Requests'], requests.map((r) => [r.type, r.status, r.count])],
    coupons: [['Coupon', 'Orders', 'Discount given (AED)'], coupons.map((c) => [c.code, c.orders, c.discountFils / 100])],
    people: [['Day', 'New accounts', 'New subscribers'], people.map((p) => [p.day, p.registrations, p.subscribers])],
    lowStock: [['SKU', 'Product', 'Size', 'Available', 'Warning level'], low.map((l) => [l.sku, l.nameEn, l.labelEn, l.available, l.threshold])],
  };
  const [header, rows] = tables[csv];
  res.attachment(`${csv}-${from}-${to}.csv`).type('text/csv').send(toCsv(header, rows));
});

insightsAdmin.get('/audit-logs', requirePermission('audit:read'), async (req, res) => {
  const q = pageQuery.extend({ entity: z.string().max(60).optional() }).parse(req.query);
  const where = q.entity ? { entity: q.entity } : {};
  const [rows, total] = await Promise.all([db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.auditLog.count({ where })]);
  const actors = await staffNames(rows.map((r) => r.actorId));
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
    version: 1, exportedAt: new Date(), categories: await db.category.findMany(), collections: await db.collection.findMany(), media: await db.media.findMany(),
    products: await db.product.findMany({ include: { variants: { include: { inventory: true } }, images: { include: { media: true } }, collections: true } }),
    bundles: await db.bundle.findMany({ include: { items: true } }), offers: await db.offer.findMany(), coupons: await db.coupon.findMany(), pages: await db.contentPage.findMany(),
    settings: await db.storeSetting.findMany(), shippingZones: await db.shippingZone.findMany(),
  };
  await audit(db, req, 'BACKUP_EXPORT', 'Catalogue', 'all');
  res.attachment(`leeduh-catalogue-${data.exportedAt.toISOString().slice(0, 10)}.json`).json(data);
});

/** Without a confirmation this only reports what would change. The type is not application/json, whose size limit is small. */
insightsAdmin.post('/backup/catalogue', requirePermission('settings:write'), raw({ type: 'application/octet-stream', limit: '20mb' }), async (req, res) => {
  const apply = req.query['confirm'] === 'RESTORE';
  const report = await restoreCatalogue(req.body, apply, (tx, after) => audit(tx, req, 'BACKUP_RESTORE', 'Catalogue', 'all', undefined, after), currentUser(req).id);
  ok(res, { applied: apply, report }, apply ? 'Catalogue restored' : 'Nothing was changed yet');
});
