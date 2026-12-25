import { Router, type Request } from 'express';
import { z } from 'zod';
import { forbidden, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { limiter } from '../../middleware/security.ts';
import { currentUser } from '../auth/session.ts';
import { addPhoto, photoBody, photoUrl, readPhoto, removeReviewPhotos } from '../media/photos.ts';
import { findShopper } from '../shopper/shopper.service.ts';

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
  const [rows, stats, byRating] = await Promise.all([
    db.review.findMany({ where, include: { user: { select: { fullName: true } }, photos: { select: { id: true } } }, orderBy: { createdAt: 'desc' }, skip: (page.page - 1) * page.limit, take: page.limit }),
    db.review.aggregate({ where, _avg: { rating: true }, _count: true }),
    db.review.groupBy({ by: ['rating'], where, _count: true }),
  ]);
  ok(res, {
    average: stats._avg.rating, count: stats._count,
    distribution: [5, 4, 3, 2, 1].map((rating) => ({ rating, count: byRating.find((r) => r.rating === rating)?._count ?? 0 })),
    items: rows.map((r) => ({ id: r.id, author: displayName(r.user.fullName), rating: r.rating, title: r.title, body: r.body, storeReply: r.storeReply, createdAt: r.createdAt, photos: r.photos.map((p) => photoUrl(p.id)) })),
  });
});

const hasReceived = (userId: string, productId: string) => db.order.count({ where: { userId, fulfillmentStatus: 'DELIVERED', items: { some: { variant: { productId } } } } });

/** Tells the product page whether to offer the form. */
reviewRoutes.get('/products/:id/reviews/mine', async (req, res) => {
  const productId = idParam(req);
  if (!req.user) return void ok(res, { canReview: false, review: null, photos: [] });
  const review = await db.review.findUnique({ where: { productId_userId: { productId, userId: req.user.id } }, include: { photos: { select: { id: true } } } });
  ok(res, {
    canReview: (await hasReceived(req.user.id, productId)) > 0, photos: review?.photos.map((p) => photoUrl(p.id)) ?? [],
    review: review && { rating: review.rating, title: review.title, body: review.body, status: review.status },
  });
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

const myReview = async (req: Request) => {
  const review = await db.review.findUnique({ where: { productId_userId: { productId: idParam(req), userId: currentUser(req).id } } });
  if (!review) throw notFound('Review');
  return review;
};
reviewRoutes.post('/products/:id/reviews/mine/photos', limiter(20, 60), photoBody, async (req, res) => {
  const { id } = await myReview(req);
  await addPhoto({ reviewId: id }, req.body);
  await db.review.update({ where: { id }, data: { status: 'PENDING' } });
  ok(res, null, 'Photo added', 201);
});
reviewRoutes.delete('/products/:id/reviews/mine/photos', async (req, res) => {
  await removeReviewPhotos((await myReview(req)).id);
  ok(res, null, 'Photos removed');
});
reviewRoutes.get('/photos/:id', async (req, res) => {
  const { data, isPublic } = await readPhoto(idParam(req), req.user, (await findShopper(req))?.id);
  res.set('Cache-Control', isPublic ? 'public, max-age=3600' : 'private, no-store').type('image/webp').send(data);
});

// Refill reminders ----------------------------------------------------------------------------
reviewRoutes.get('/account/reminders', async (req, res) =>
  ok(res, await db.refillReminder.findMany({
    where: { userId: currentUser(req).id, OR: [{ sentAt: null }, { everyDays: { not: null } }] }, orderBy: { remindAt: 'asc' },
    select: { id: true, remindAt: true, everyDays: true, pausedAt: true, variant: { select: { labelEn: true, labelAr: true, product: { select: { nameEn: true, nameAr: true, slug: true } } } } },
  })),
);
export const reminderBody = z.strictObject({ days: z.number().int().min(7).max(365), repeat: z.boolean().default(false) });
reviewRoutes.put('/account/reminders/:variantId', async (req, res) => {
  const key = { userId: currentUser(req).id, variantId: idParam(req, 'variantId') };
  const { days, repeat } = reminderBody.parse(req.body);
  if (!(await db.productVariant.count({ where: { id: key.variantId, active: true, product: { status: 'PUBLISHED' } } }))) throw notFound('Product');
  const remindAt = new Date(Date.now() + days * 24 * 3_600_000);
  // A new row gets a new id, so its email is not mistaken for one already sent.
  await db.$transaction([db.refillReminder.deleteMany({ where: key }), db.refillReminder.create({ data: { ...key, remindAt, everyDays: repeat ? days : null } })]);
  ok(res, { remindAt }, 'We will email you a reminder');
});
export const reminderPauseBody = z.strictObject({ paused: z.boolean() });
reviewRoutes.patch('/account/reminders/:id', async (req, res) => {
  const { paused } = reminderPauseBody.parse(req.body);
  const { count } = await db.refillReminder.updateMany({ where: { id: idParam(req), userId: currentUser(req).id }, data: { pausedAt: paused ? new Date() : null } });
  if (!count) throw notFound('Reminder');
  ok(res, null, paused ? 'Reminder paused' : 'Reminder resumed');
});
reviewRoutes.delete('/account/reminders/:id', async (req, res) => {
  await db.refillReminder.deleteMany({ where: { id: idParam(req), userId: currentUser(req).id } });
  ok(res, null, 'Reminder removed');
});
