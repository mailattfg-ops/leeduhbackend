import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { badRequest, conflict, notFound } from '../../common/errors.ts';
import { db } from '../../config/database.ts';
import { storage } from './storage.ts';

const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif']);

/** Every upload is decoded and re-encoded, which proves it is an image and drops metadata such as GPS location. */
export async function uploadImage(input: Buffer, alt: { altEn: string | null; altAr: string | null }) {
  const image = sharp(input, { limitInputPixels: 50_000_000 });
  const { format } = await image.metadata().catch(() => ({ format: undefined }));
  if (!format || !FORMATS.has(format)) throw badRequest('INVALID_IMAGE', 'Please upload a JPEG, PNG, WebP or AVIF image');
  const { data, info } = await image.rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer({ resolveWithObject: true })
    .catch(() => { throw badRequest('INVALID_IMAGE', 'This image could not be read'); });
  const key = `${randomUUID()}.webp`;
  const url = await storage.save(key, data, 'image/webp');
  return db.media.create({ data: { key, url, mime: 'image/webp', width: info.width, height: info.height, bytes: info.size, ...alt } });
}

export async function deleteImage(id: string) {
  const media = await db.media.findUnique({ where: { id }, include: { products: true } });
  if (!media) throw notFound('Image');
  if (media.products.length) throw conflict('IN_USE', 'This image is still used by a product');
  await db.media.delete({ where: { id } });
  // Imported images (images/…) ship with the storefront and are not ours to remove.
  if (!media.key.includes('/')) await storage.remove(media.key);
  return media;
}
