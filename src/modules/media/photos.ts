import { randomUUID } from 'node:crypto';
import { raw, type Request } from 'express';
import { badRequest, conflict, notFound } from '../../common/errors.ts';
import { db } from '../../config/database.ts';
import { cleanImage } from './media.service.ts';
import { privateStorage } from './storage.ts';

const MAX_PHOTOS = 3;
export const photoUrl = (id: string) => `/api/v1/photos/${id}`;
/** The request body is the image file itself. */
export const photoBody = raw({ type: 'image/*', limit: '8mb' });

export async function addPhoto(owner: { reviewId: string } | { requestId: string }, body: unknown) {
  if (!Buffer.isBuffer(body)) throw badRequest('INVALID_IMAGE', 'Please upload a JPEG, PNG, WebP or AVIF image');
  if ((await db.photo.count({ where: owner })) >= MAX_PHOTOS) throw conflict('TOO_MANY_PHOTOS', 'You can add up to 3 photos');
  const { data } = await cleanImage(body, 1600);
  const key = `${randomUUID()}.webp`;
  await privateStorage.save(key, data);
  return db.photo.create({ data: { key, ...owner } });
}

/** Approved review photos are public. Everything else is for its owner and the staff who handle it. */
export async function readPhoto(id: string, user: Request['user'], shopperId: string | undefined) {
  const photo = await db.photo.findUnique({ where: { id }, include: { review: true, request: { include: { order: true } } } });
  const order = photo?.request?.order;
  const allowed = photo?.review
    ? photo.review.status === 'APPROVED' || photo.review.userId === user?.id || user?.permissions.includes('marketing:read')
    : order && ((order.userId ? order.userId === user?.id : order.shopperId === shopperId) || user?.permissions.includes('orders:read'));
  if (!photo || !allowed) throw notFound('Photo');
  return { data: await privateStorage.read(photo.key), isPublic: photo.review?.status === 'APPROVED' };
}

export async function removeReviewPhotos(reviewId: string) {
  const photos = await db.photo.findMany({ where: { reviewId } });
  await db.photo.deleteMany({ where: { reviewId } });
  for (const { key } of photos) await privateStorage.remove(key);
}
