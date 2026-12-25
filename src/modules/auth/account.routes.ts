import { Router } from 'express';
import { z } from 'zod';
import { badRequest, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { addressSchema, phone } from '../orders/order.service.ts';
import { customerOrderInclude, toCustomerOrder } from '../orders/order.view.ts';
import { getSetting } from '../settings/settings.service.ts';
import { currentUser, endSession } from './session.ts';

export const accountRoutes = Router();
accountRoutes.use((req, _res, next) => {
  currentUser(req);
  next();
});

export const profileSchema = z.strictObject({
  fullName: z.string().trim().min(1).max(120),
  phone: phone.nullable(),
  locale: z.enum(['en', 'ar']),
  marketingOptIn: z.boolean(),
}).partial();

accountRoutes.patch('/', async (req, res) => {
  const { id, fullName, phone, locale, marketingOptIn } = await db.userProfile.update({ where: { id: currentUser(req).id }, data: profileSchema.parse(req.body) });
  ok(res, { id, fullName, phone, locale, marketingOptIn }, 'Profile saved');
});

export const deactivateBody = z.strictObject({ confirmEmail: z.string().trim().toLowerCase() });
/** Closes the account to sign-in. Order records stay, as accounting needs them. */
accountRoutes.post('/deactivate', async (req, res) => {
  const user = currentUser(req);
  const { confirmEmail } = deactivateBody.parse(req.body);
  if (confirmEmail !== user.email) throw badRequest('CONFIRMATION_MISMATCH', 'Type your account email to confirm');
  if (user.roles.length) throw badRequest('STAFF_ACCOUNT', 'Ask an owner to remove your staff access first');
  await db.$transaction([
    db.userProfile.update({ where: { id: user.id }, data: { disabledAt: new Date(), marketingOptIn: false } }),
    db.auditLog.create({ data: { actorId: user.id, action: 'ACCOUNT_DEACTIVATE', entity: 'UserProfile', entityId: user.id, requestId: String(req.id) } }),
    db.session.deleteMany({ where: { userId: user.id } }),
  ]);
  await endSession(req, res);
  ok(res, null, 'Your account is closed');
});

const listAddresses = (userId: string) => db.address.findMany({ where: { userId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], omit: { userId: true } });
export const addressBody = addressSchema.extend({ isDefault: z.boolean().default(false) });

accountRoutes.get('/addresses', async (req, res) => ok(res, await listAddresses(currentUser(req).id)));

accountRoutes.post('/addresses', async (req, res) => {
  const userId = currentUser(req).id;
  const data = addressBody.parse(req.body);
  await db.$transaction(async (tx) => {
    const isDefault = data.isDefault || (await tx.address.count({ where: { userId } })) === 0;
    if (isDefault) await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    await tx.address.create({ data: { ...data, isDefault, userId } });
  });
  ok(res, await listAddresses(userId), 'Address saved', 201);
});

accountRoutes.put('/addresses/:id', async (req, res) => {
  const userId = currentUser(req).id;
  const id = idParam(req);
  const data = addressBody.parse(req.body);
  await db.$transaction(async (tx) => {
    if (data.isDefault) await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    const { count } = await tx.address.updateMany({ where: { id, userId }, data });
    if (!count) throw notFound('Address');
  });
  ok(res, await listAddresses(userId), 'Address saved');
});

accountRoutes.delete('/addresses/:id', async (req, res) => {
  const userId = currentUser(req).id;
  const { count } = await db.address.deleteMany({ where: { id: idParam(req), userId } });
  if (!count) throw notFound('Address');
  ok(res, await listAddresses(userId), 'Address removed');
});

accountRoutes.get('/orders', async (req, res) => {
  const [page, policy] = [pageQuery.parse(req.query), await getSetting('returns')];
  const where = { userId: currentUser(req).id };
  const [orders, total] = await Promise.all([
    db.order.findMany({ where, include: customerOrderInclude, orderBy: { createdAt: 'desc' }, skip: (page.page - 1) * page.limit, take: page.limit }),
    db.order.count({ where }),
  ]);
  paginated(res, orders.map((o) => toCustomerOrder(o, policy)), total, page);
});
