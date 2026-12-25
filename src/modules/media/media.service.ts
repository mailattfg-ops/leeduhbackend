import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { badRequest, conflict, notFound } from '../../common/errors.ts';
import { db } from '../../config/database.ts';
import type { Media } from '../../generated/prisma/client.ts';
import { storage } from './storage.ts';

const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif']);

export const SIZES = [400, 800] as const;
/** Smaller copies sit beside the original as <name>-400.webp and so on. */
export const sizeKey = (key: string, width: number) => key.replace(/\.webp$/, `-${width}.webp`);

/** Catalogue images that ship with the storefront (key with a slash) have one size only. */
export const srcSet = (m: Pick<Media, 'key' | 'url' | 'width'>) =>
  m.key.includes('/') ? null : [...SIZES.filter((w) => w < m.width).map((w) => `${sizeKey(m.url, w)} ${w}w`), `${m.url} ${m.width}w`].join(', ');

/** Every upload is decoded and re-encoded, which proves it is an image and drops metadata such as GPS location. */
export async function cleanImage(input: Buffer, max = 2000) {
  const image = sharp(input, { limitInputPixels: 50_000_000 });
  const { format } = await image.metadata().catch(() => ({ format: undefined }));
  if (!format || !FORMATS.has(format)) throw badRequest('INVALID_IMAGE', 'Please upload a JPEG, PNG, WebP or AVIF image');
  return image.rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer({ resolveWithObject: true })
    .catch(() => { throw badRequest('INVALID_IMAGE', 'This image could not be read'); });
}

export async function uploadImage(input: Buffer, alt: { altEn: string | null; altAr: string | null }) {
  const { data, info } = await cleanImage(input);
  const key = `${randomUUID()}.webp`;
  for (const width of SIZES) if (width < info.width) await storage.save(sizeKey(key, width), await sharp(data).resize({ width }).webp({ quality: 80 }).toBuffer(), 'image/webp');
  const url = await storage.save(key, data, 'image/webp');
  return db.media.create({ data: { key, url, mime: 'image/webp', width: info.width, height: info.height, bytes: info.size, ...alt } });
}

/** The store logo for documents, or null when none was uploaded. Only our own library is read, never an outside address. */
export async function logoPng(url: string) {
  const media = url ? await db.media.findFirst({ where: { url, key: { not: { contains: '/' } } } }) : null;
  return media && sharp(await storage.read(media.key)).resize({ height: 160, withoutEnlargement: true }).png().toBuffer();
}

/** Logos and banners are stored as addresses inside settings. */
const usedInSettings = async (url: string) => (await db.storeSetting.findMany()).some((s) => JSON.stringify(s.value).includes(JSON.stringify(url)));

export async function deleteImage(id: string) {
  const media = await db.media.findUnique({ where: { id }, include: { _count: { select: { products: true, variants: true, bundles: true } } } });
  if (!media) throw notFound('Image');
  const { _count: uses } = media;
  if (uses.products + uses.variants + uses.bundles || (await usedInSettings(media.url))) throw conflict('IN_USE', 'This image is still used in the store');
  await db.media.delete({ where: { id } });
  // Imported images (images/…) ship with the storefront and are not ours to remove.
  if (!media.key.includes('/')) for (const key of [media.key, ...SIZES.filter((w) => w < media.width).map((w) => sizeKey(media.key, w))]) await storage.remove(key);
  return media;
}
