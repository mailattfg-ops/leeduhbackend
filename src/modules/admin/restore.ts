import { z } from 'zod';
import { badRequest } from '../../common/errors.ts';
import { db, type Tx } from '../../config/database.ts';
import { Emirate } from '../../generated/prisma/enums.ts';
import { settingSchemas, type SettingKey } from '../settings/settings.service.ts';
import { groupBody } from './catalog.admin.ts';
import { bundleBody, couponBody, offerBody, pageBody } from './marketing.admin.ts';
import { productPatch, variantPatch, zoneSchema } from './admin.routes.ts';

const id = z.uuid();
const count = z.number().int().min(0).max(1_000_000);
/** Copies from the export also hold dates and other extras, which are dropped instead of refused. */
const loose = <S extends z.ZodRawShape>(shape: S) => z.object(shape);

/** Built when needed: this file and admin.routes.ts import each other. The rules are those of the admin forms. */
const fileSchema = () => {
  const media = loose({
    id, key: z.string().max(300).regex(/^[\w./-]+$/).refine((k) => !k.includes('..')), url: z.string().max(500).regex(/^\/(?!\/)[\w./%-]+$|^https:\/\/[^\s"'<>\\]+$/), mime: z.string().regex(/^image\/[a-z]+$/),
    width: count, height: count, bytes: z.number().int().min(0), altEn: z.string().max(200).nullable(), altAr: z.string().max(200).nullable(),
  });
  const variant = loose({ ...variantPatch.required().shape, id, isDefault: z.boolean(), sortOrder: count, inventory: loose({ onHand: count, lowStockThreshold: count }).nullable() });
  const { taxCategory, ...product } = productPatch.required().shape;
  return loose({
    version: z.literal(1).default(1),
    /** Copies made before 30 December 2026 only hold the photos inside each product. */
    media: z.array(media).max(20_000).default([]),
    categories: z.array(loose({ ...groupBody.shape, id })).max(1000), collections: z.array(loose({ ...groupBody.shape, id })).max(1000),
    products: z.array(loose({
      ...product, taxCategory: taxCategory.default('STANDARD'), id, slug: groupBody.shape.slug, legacyId: z.string().max(120).nullable(), categoryId: id,
      variants: z.array(variant).max(100), images: z.array(loose({ mediaId: id, sortOrder: count, media })).max(100), collections: z.array(loose({ collectionId: id })).max(100),
    })).max(5000),
    bundles: z.array(loose({ ...bundleBody.shape, id, items: z.array(loose({ variantId: id, quantity: z.number().int().min(1).max(20) })).min(1).max(30) })).max(1000),
    offers: z.array(loose({ ...offerBody.shape, id })).max(1000), coupons: z.array(loose({ ...couponBody.shape, id })).max(10_000),
    pages: z.array(loose({ ...pageBody.shape, slug: groupBody.shape.slug })).max(1000),
    settings: z.array(loose({ key: z.enum(Object.keys(settingSchemas) as [SettingKey, ...SettingKey[]]), value: z.unknown() })).max(50).transform((rows, ctx) => rows.map(({ key, value }) => {
      const parsed = settingSchemas[key].safeParse(value);
      if (!parsed.success) ctx.addIssue({ code: 'custom', path: [key], message: parsed.error.issues[0]?.message ?? 'Invalid setting' });
      return { key, value: parsed.data ?? {} };
    })),
    shippingZones: z.array(loose({ ...zoneSchema.shape, emirate: z.enum(Emirate) })).max(7),
  });
};

type Row = Record<string, unknown>;
/** The same text for the same content, whatever the order of the keys. */
const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => a.localeCompare(b))) : v)) ?? 'null';

export interface RestoreLine { section: string; added: number; changed: number; same: number }

/**
 * Puts a downloaded catalogue copy back. It never deletes: what was added to the store since stays.
 * Stock of sizes that still exist is left alone, because the copy's numbers are old. Everything or nothing is saved.
 */
export async function restoreCatalogue(body: unknown, apply: boolean, log: (tx: Tx, report: RestoreLine[]) => Promise<unknown>, actorId: string): Promise<RestoreLine[]> {
  let content: unknown;
  try {
    content = Buffer.isBuffer(body) ? JSON.parse(body.toString('utf8')) : undefined;
  } catch { /* handled below */ }
  if (!content) throw badRequest('INVALID_FILE', 'This is not a catalogue copy');
  const file = fileSchema().parse(content);
  const report: RestoreLine[] = [];

  await db.$transaction(async (tx) => {
    async function section<T extends Row>(name: string, rows: T[], key: (row: T) => string, current: Row[], write: (row: T, isNew: boolean) => Promise<unknown>) {
      const existing = new Map(current.map((r) => [key(r as T), r]));
      const line = { section: name, added: 0, changed: 0, same: 0 };
      for (const row of rows) {
        const old = existing.get(key(row));
        const same = old && Object.entries(row).every(([k, v]) => canon(v) === canon(old[k]));
        line[!old ? 'added' : same ? 'same' : 'changed'] += 1;
        if (apply && !same) await write(row, !old);
      }
      report.push(line);
    }
    const byId = (r: Row) => String(r['id']);
    const variants = file.products.flatMap((p) => p.variants.map((v) => ({ ...v, productId: p.id })));
    const media = [...new Map([...file.media, ...file.products.flatMap((p) => p.images.map((i) => i.media))].map((m) => [m.id, m])).values()];

    await section('Categories', file.categories, byId, await tx.category.findMany(), (r) => tx.category.upsert({ where: { id: r.id }, create: r, update: r }));
    await section('Collections', file.collections, byId, await tx.collection.findMany(), (r) => tx.collection.upsert({ where: { id: r.id }, create: r, update: r }));
    await section('Photos', media, byId, await tx.media.findMany(), (r) => tx.media.upsert({ where: { id: r.id }, create: r, update: r }));
    const placed = (p: { images: { mediaId: string; sortOrder: number }[]; collections: { collectionId: string }[] }) => ({
      images: p.images.toSorted((a, b) => a.sortOrder - b.sortOrder).map(({ mediaId, sortOrder }) => ({ mediaId, sortOrder })), collections: p.collections.map((c) => c.collectionId).toSorted(),
    });
    await section('Products', file.products.map(({ variants: _sizes, ...p }) => ({ ...p, ...placed(p) })), byId, (await tx.product.findMany({ include: { images: true, collections: true } })).map((p) => ({ ...p, ...placed(p) })), async ({ images, collections, ...r }) => {
      await tx.product.upsert({ where: { id: r.id }, create: r, update: r });
      await tx.productImage.deleteMany({ where: { productId: r.id } });
      await tx.productImage.createMany({ data: images.map((i) => ({ ...i, productId: r.id })) });
      await tx.productCollection.deleteMany({ where: { productId: r.id } });
      await tx.productCollection.createMany({ data: collections.map((collectionId) => ({ collectionId, productId: r.id })) });
    });
    const stockOf = new Map(variants.map((v) => [v.id, v.inventory]));
    await section('Sizes and prices', variants.map(({ inventory: _stock, ...v }) => v), byId, await tx.productVariant.findMany(), async (r, isNew) => {
      await tx.productVariant.upsert({ where: { id: r.id }, create: r, update: r });
      if (!isNew) return;
      const { onHand = 0, lowStockThreshold = 5 } = stockOf.get(r.id) ?? {};
      await tx.inventory.create({ data: { variantId: r.id, onHand, lowStockThreshold } });
      if (onHand) await tx.stockMovement.create({ data: { variantId: r.id, type: 'ADJUSTMENT', adjustment: 'OTHER', quantity: onHand, onHandAfter: onHand, reason: 'Restored from a catalogue copy', actorId } });
    });
    const inSet = (items: { variantId: string; quantity: number }[]) => items.map(({ variantId, quantity }) => ({ variantId, quantity })).toSorted((a, b) => a.variantId.localeCompare(b.variantId));
    await section('Sets', file.bundles.map((b) => ({ ...b, items: inSet(b.items) })), byId, (await tx.bundle.findMany({ include: { items: true } })).map((b) => ({ ...b, items: inSet(b.items) })), async ({ items, ...r }) => {
      await tx.bundle.upsert({ where: { id: r.id }, create: { ...r, items: { create: items } }, update: { ...r, items: { deleteMany: {}, create: items } } });
    });
    await section('Offers', file.offers, byId, await tx.offer.findMany(), (r) => tx.offer.upsert({ where: { id: r.id }, create: r, update: r }));
    await section('Coupons', file.coupons, byId, await tx.coupon.findMany(), (r) => tx.coupon.upsert({ where: { id: r.id }, create: r, update: r }));
    await section('Pages', file.pages, (r) => r.slug, await tx.contentPage.findMany(), (r) => tx.contentPage.upsert({ where: { slug: r.slug }, create: r, update: r }));
    await section('Settings', file.settings, (r) => r.key, (await tx.storeSetting.findMany()).map((s) => ({ ...s, value: settingSchemas[s.key as SettingKey]?.safeParse(s.value).data })), (r) => tx.storeSetting.upsert({ where: { key: r.key }, create: { key: r.key, value: r.value, updatedBy: actorId }, update: { value: r.value, updatedBy: actorId } }));
    await section('Delivery zones', file.shippingZones, (r) => r.emirate, await tx.shippingZone.findMany(), (r) => tx.shippingZone.upsert({ where: { emirate: r.emirate }, create: r, update: r }));
    if (apply) await log(tx, report);
  }, { timeout: 60_000 });
  return report;
}
