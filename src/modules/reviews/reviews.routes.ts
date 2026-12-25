import { Router } from 'express';
import { z } from 'zod';
import { forbidden, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { limiter } from '../../middleware/security.ts';
import { currentUser } from '../auth/session.ts';

export const reviewRoutes = Router();
export const reviewBody = z.strictObject({ rating: z.number().int().min(1).max(5), title: z.string().trim().min(2).max(120), body: z.string().trim().min(10).max(3000) });

/** First name and initial only: full names of customers are private. */
const displayName = (fullName: string) => {
  const [first = '', ...rest] = fullName.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${[...last][0]}.` : first;
};

reviewRoutes.get('/products/:id/reviews', async (req, res) => {
  const page = pageQuery.parse(req.query);
  const where = { productId: idParam(req), status: 'APPROVED' as const };
  const [rows, stats] = await Promise.all([
    db.review.findMany({ where, include: { user: { select: { fullName: true } } }, orderBy: { createdAt: 'desc' }, skip: (page.page - 1) * page.limit, take: page.limit }),
    db.review.aggregate({ where, _avg: { rating: true }, _count: true }),
  ]);
  ok(res, {
    average: stats._avg.rating, count: stats._count,
    items: rows.map((r) => ({ id: r.id, author: displayName(r.user.fullName), rating: r.rating, title: r.title, body: r.body, storeReply: r.storeReply, createdAt: r.createdAt })),
  });
});

const hasReceived = (userId: string, productId: string) => db.order.count({ where: { userId, fulfillmentStatus: 'DELIVERED', items: { some: { variant: { productId } } } } });

/** Tells the product page whether to offer the form. */
reviewRoutes.get('/products/:id/reviews/mine', async (req, res) => {
  const productId = idParam(req);
  if (!req.user) return void ok(res, { canReview: false, review: null });
  const review = await db.review.findUnique({ where: { productId_userId: { productId, userId: req.user.id } }, select: { rating: true, title: true, body: true, status: true } });
  ok(res, { canReview: (await hasReceived(req.user.id, productId)) > 0, review });
});

/** Edits go back to moderation. */
reviewRoutes.put('/products/:id/reviews/mine', limiter(10, 60), async (req, res) => {
  const userId = currentUser(req).id;
  const productId = idParam(req);
  const data = reviewBody.parse(req.body);
  if (!(await hasReceived(userId, productId))) throw forbidden('Only customers who received this product can review it');
  await db.review.upsert({ where: { productId_userId: { productId, userId } }, create: { ...data, productId, userId }, update: { ...data, status: 'PENDING' } });
  ok(res, null, 'Thank you. Your review will appear once it is approved.', 202);
});

// Refill reminders ----------------------------------------------------------------------------
reviewRoutes.get('/account/reminders', async (req, res) =>
  ok(res, await db.refillReminder.findMany({
    where: { userId: currentUser(req).id, sentAt: null }, orderBy: { remindAt: 'asc' },
    select: { id: true, remindAt: true, variant: { select: { labelEn: true, labelAr: true, product: { select: { nameEn: true, nameAr: true, slug: true } } } } },
  })),
);
export const reminderBody = z.strictObject({ days: z.number().int().min(7).max(365) });
reviewRoutes.put('/account/reminders/:variantId', async (req, res) => {
  const key = { userId: currentUser(req).id, variantId: idParam(req, 'variantId') };
  const { days } = reminderBody.parse(req.body);
  if (!(await db.productVariant.count({ where: { id: key.variantId, active: true, product: { status: 'PUBLISHED' } } }))) throw notFound('Product');
  const remindAt = new Date(Date.now() + days * 24 * 3_600_000);
  // A new row gets a new id, so its email is not mistaken for one already sent.
  await db.$transaction([db.refillReminder.deleteMany({ where: key }), db.refillReminder.create({ data: { ...key, remindAt } })]);
  ok(res, { remindAt }, 'We will email you a reminder');
});
reviewRoutes.delete('/account/reminders/:id', async (req, res) => {
  await db.refillReminder.deleteMany({ where: { id: idParam(req), userId: currentUser(req).id } });
  ok(res, null, 'Reminder removed');
});
