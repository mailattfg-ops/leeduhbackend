import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.ts';
import { toCsv } from '../../common/csv.ts';
import { badRequest, conflict, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { RequestStatus, RequestType, StaffRole } from '../../generated/prisma/enums.ts';
import { creditNoteDraft } from '../documents/documents.service.ts';
import { photoUrl } from '../media/photos.ts';
import { identity } from '../auth/identity.ts';
import { currentUser, requirePermission } from '../auth/session.ts';
import { nextRequestStatus, updateRequest } from '../orders/requests.service.ts';

export const customersAdmin = Router();
const summary = { id: true, email: true, fullName: true, phone: true, locale: true, marketingOptIn: true, disabledAt: true, createdAt: true, _count: { select: { orders: true } } } as const;

customersAdmin.get('/customers', requirePermission('customers:read'), async (req, res) => {
  const q = pageQuery.extend({ search: z.string().trim().max(100).optional() }).parse(req.query);
  const contains = { contains: q.search ?? '', mode: 'insensitive' as const };
  const where: Prisma.UserProfileWhereInput = { roles: { none: {} }, ...(q.search && { OR: [{ fullName: contains }, { email: contains }, { phone: contains }] }) };
  const [rows, total] = await Promise.all([db.userProfile.findMany({ where, select: summary, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.userProfile.count({ where })]);
  paginated(res, rows, total, q);
});
customersAdmin.get('/customers/export', requirePermission('customers:export'), async (req, res) => {
  const rows = await db.userProfile.findMany({ where: { roles: { none: {} } }, select: summary, orderBy: { createdAt: 'asc' } });
  await audit(db, req, 'CUSTOMER_EXPORT', 'UserProfile', 'all', undefined, { count: rows.length });
  res.attachment('customers.csv').type('text/csv').send(toCsv(['Name', 'Email', 'Phone', 'Marketing opt-in', 'Orders', 'Joined'], rows.map((r) => [r.fullName, r.email, r.phone, r.marketingOptIn, r._count.orders, r.createdAt])));
});
customersAdmin.get('/customers/:id', requirePermission('customers:read'), async (req, res) => {
  const customer = await db.userProfile.findFirst({
    where: { id: idParam(req), roles: { none: {} } },
    select: { ...summary, addresses: { omit: { userId: true } }, orders: { select: { id: true, reference: true, status: true, financialStatus: true, totalFils: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50 } },
  });
  if (!customer) throw notFound('Customer');
  ok(res, customer);
});
export const accessBody = z.strictObject({ disabled: z.boolean() });
customersAdmin.post('/customers/:id/access', requirePermission('customers:write'), async (req, res) => {
  const id = idParam(req);
  const { disabled } = accessBody.parse(req.body);
  await db.$transaction(async (tx) => {
    const { count } = await tx.userProfile.updateMany({ where: { id, roles: { none: {} } }, data: { disabledAt: disabled ? new Date() : null } });
    if (!count) throw notFound('Customer');
    if (disabled) await tx.session.deleteMany({ where: { userId: id } });
    await audit(tx, req, disabled ? 'CUSTOMER_DISABLE' : 'CUSTOMER_ENABLE', 'UserProfile', id);
  });
  ok(res, null, disabled ? 'Account closed' : 'Account reopened');
});

// Cancellation, return and refund requests ----------------------------------------------------
customersAdmin.get('/requests', requirePermission('orders:read'), async (req, res) => {
  const q = pageQuery.extend({ type: z.enum(RequestType).optional(), status: z.enum(RequestStatus).optional() }).parse(req.query);
  const where = { ...(q.type && { type: q.type }), ...(q.status && { status: q.status }) };
  const [rows, total] = await Promise.all([
    db.customerRequest.findMany({ where, include: {
      order: { select: { reference: true, customerName: true, status: true, financialStatus: true, fulfillmentStatus: true, totalFils: true } },
      items: { include: { orderItem: { select: { nameEn: true, variantLabel: true, sku: true } } } }, photos: { select: { id: true } },
    }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
    db.customerRequest.count({ where }),
  ]);
  paginated(res, rows.map(({ photos, ...r }) => ({ ...r, photos: photos.map((p) => photoUrl(p.id)), next: nextRequestStatus(r) })), total, q);
});
/** `eligibleFils` belongs to approving a refund, `restock` to finishing the inspection of a return. */
export const resolveBody = z.strictObject({
  status: z.enum(RequestStatus), staffNote: z.string().trim().max(1000).nullable().optional(), eligibleFils: z.number().int().min(0).optional(),
  restock: z.array(z.strictObject({ orderItemId: z.uuid(), quantity: z.number().int().min(0).max(1000) })).max(50).optional(),
});
customersAdmin.post('/requests/:id/resolve', requirePermission('orders:write'), async (req, res) => {
  const input = resolveBody.parse(req.body);
  const request = await updateRequest(idParam(req), input, currentUser(req).id);
  await audit(db, req, 'REQUEST_UPDATE', 'CustomerRequest', request.id, undefined, { ...input, type: request.type });
  ok(res, request, 'Request updated');
});

customersAdmin.get('/requests/:id/credit-note', requirePermission('orders:read'), async (req, res) => {
  const { filename, pdf } = await creditNoteDraft(idParam(req), z.enum(['en', 'ar']).optional().parse(req.query['lang']));
  res.attachment(filename).type('application/pdf').send(pdf);
});

// Contact messages ----------------------------------------------------------------------------
customersAdmin.get('/messages', requirePermission('support:read'), async (req, res) => {
  const q = pageQuery.extend({ open: z.enum(['true']).optional() }).parse(req.query);
  const where = q.open ? { resolvedAt: null } : {};
  const [rows, total] = await Promise.all([db.contactMessage.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.contactMessage.count({ where })]);
  paginated(res, rows, total, q);
});
export const messageBody = z.strictObject({ resolved: z.boolean(), read: z.boolean() }).partial();
customersAdmin.patch('/messages/:id', requirePermission('support:write'), async (req, res) => {
  const { resolved, read } = messageBody.parse(req.body);
  ok(res, await db.contactMessage.update({ where: { id: idParam(req) }, data: { ...(read !== undefined && { readAt: read ? new Date() : null }), ...(resolved !== undefined && { readAt: new Date(), resolvedAt: resolved ? new Date() : null }) } }), 'Message updated');
});

// Staff ---------------------------------------------------------------------------------------
customersAdmin.get('/staff', requirePermission('staff:write'), async (_req, res) => {
  const staff = await db.userProfile.findMany({ where: { roles: { some: {} } }, select: { id: true, email: true, fullName: true, disabledAt: true, roles: { select: { role: true } } }, orderBy: { email: 'asc' } });
  ok(res, staff.map((s) => ({ ...s, roles: s.roles.map((r) => r.role) })));
});
export const staffBody = z.strictObject({ email: z.email().toLowerCase(), roles: z.array(z.enum(StaffRole)).max(8) });
/** Gives roles to someone who already registered; an empty list removes staff access. */
customersAdmin.put('/staff', requirePermission('staff:write'), async (req, res) => {
  const { email, roles } = staffBody.parse(req.body);
  await db.$transaction(async (tx) => {
    // One lock for every role change, so two owners cannot remove each other at the same moment.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(727001)::text`;
    const user = await tx.userProfile.findUnique({ where: { email }, include: { roles: true } });
    if (!user) throw badRequest('UNKNOWN_USER', 'This person needs to create an account first');
    await tx.userRole.deleteMany({ where: { userId: user.id } });
    await tx.userRole.createMany({ data: [...new Set(roles)].map((role) => ({ userId: user.id, role })) });
    if (!(await tx.userRole.count({ where: { role: 'OWNER', user: { disabledAt: null } } }))) throw conflict('LAST_OWNER', 'The store needs at least one owner');
    await tx.session.deleteMany({ where: { userId: user.id } });
    await audit(tx, req, 'STAFF_ROLES', 'UserProfile', user.id, { roles: user.roles.map((r) => r.role) }, { roles });
  });
  ok(res, null, 'Staff access saved. They need to sign in again.');
});
/** They sign in with their password alone once more, and must set up a new phone before the admin area opens. */
customersAdmin.delete('/staff/:id/mfa', requirePermission('staff:write'), async (req, res) => {
  const id = idParam(req);
  if (!(await db.userRole.count({ where: { userId: id } }))) throw notFound('Staff member');
  await identity.resetMfa(id);
  await db.session.deleteMany({ where: { userId: id } });
  await audit(db, req, 'MFA_RESET', 'UserProfile', id);
  ok(res, null, 'Two-step sign-in was reset. They need to set it up again.');
});
