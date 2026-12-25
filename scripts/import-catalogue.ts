// Imports the original storefront's products. Creates what is missing and never edits existing rows.
//   npm run import:catalogue             report only
//   npm run import:catalogue -- --apply  write to the database
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { db } from '../src/config/database.ts';

const schema = z.array(
  z.object({
    legacyId: z.string(), category: z.enum(['perfume', 'home-purifier', 'car-purifier']), format: z.string(), nameEn: z.string(), nameAr: z.string().nullable(),
    subtitleEn: z.string(), familyEn: z.string(), descriptionEn: z.string(), topNotesEn: z.string(), heartNotesEn: z.string(), baseNotesEn: z.string(),
    color: z.string(), highlight: z.string(), badgeEn: z.string().nullable(), image: z.object({ file: z.string(), width: z.number(), height: z.number(), bytes: z.number() }), salesCount: z.number(),
    sizes: z.array(z.object({ label: z.string(), priceAed: z.number().positive(), isDefault: z.boolean() })).min(1),
  }),
);
const products = schema.parse(JSON.parse(readFileSync(new URL('../prisma/data/original-catalogue.json', import.meta.url), 'utf8')));

const categories = {
  perfume: { slug: 'fine-perfumes', nameEn: 'Fine Perfumes', nameAr: 'عطور فاخرة', sortOrder: 0 },
  'home-purifier': { slug: 'home-purifiers', nameEn: 'Home Purifiers', nameAr: 'معطرات المنزل', sortOrder: 1 },
  'car-purifier': { slug: 'car-purifiers', nameEn: 'Car Purifiers', nameAr: 'معطرات السيارة', sortOrder: 2 },
};
// Sales-based badges came from invented sales figures, so they are not carried over.
const unsupportedBadge = /best|coveted/i;
const skuOf = (id: string, label: string) => `LD-${id}-${label}`.toUpperCase().replaceAll('×', 'X').replace(/[^A-Z0-9]+/g, '-');
// The original "Recommended" row showed these eight products.
const featured = new Set(products.toSorted((a, b) => b.salesCount - a.salesCount).slice(0, 8).map((p) => p.legacyId));

const skus = products.flatMap((p) => p.sizes.map((s) => skuOf(p.legacyId, s.label)));
const duplicates = skus.filter((s, i) => skus.indexOf(s) !== i);
if (duplicates.length) throw new Error(`Duplicate SKUs: ${duplicates.join(', ')}`);

const existing = new Set((await db.product.findMany({ where: { legacyId: { in: products.map((p) => p.legacyId) } }, select: { legacyId: true } })).map((p) => p.legacyId));
const missing = products.filter((p) => !existing.has(p.legacyId));
const sharedImages = Object.entries(Object.groupBy(products, (p) => p.image.file)).filter(([, group]) => new Set(group?.map((p) => p.nameEn.split(' ')[0])).size > 1);

console.log(`Products in file: ${products.length} (${skus.length} sizes) · already imported: ${existing.size} · to create: ${missing.length}`);
console.log(`Badges dropped as unsupported claims: ${missing.filter((p) => p.badgeEn && unsupportedBadge.test(p.badgeEn)).map((p) => `${p.legacyId} "${p.badgeEn}"`).join(', ') || 'none'}`);
console.log(`Different products sharing one photo file name: ${sharedImages.map(([file]) => file).join(', ') || 'none'}`);
console.log('Missing from the source: stock quantities (created as 0 = sold out), Arabic descriptions and notes');

if (process.argv.includes('--apply')) {
  await db.$transaction(async (tx) => {
    for (const p of missing) {
      const category = await tx.category.upsert({ where: { slug: categories[p.category].slug }, create: categories[p.category], update: {} });
      const { file, ...size } = p.image;
      const key = `images/${file}`;
      const media = await tx.media.upsert({ where: { key }, create: { key, url: `/${key}`, mime: 'image/webp', ...size, altEn: p.nameEn }, update: {} });
      await tx.product.create({
        data: {
          legacyId: p.legacyId, slug: p.legacyId, status: 'PUBLISHED', format: p.format, categoryId: category.id, nameEn: p.nameEn, nameAr: p.nameAr,
          subtitleEn: p.subtitleEn, familyEn: p.familyEn, descriptionEn: p.descriptionEn, topNotesEn: p.topNotesEn, heartNotesEn: p.heartNotesEn, baseNotesEn: p.baseNotesEn,
          color: p.color, highlight: p.highlight, badgeEn: p.badgeEn && !unsupportedBadge.test(p.badgeEn) ? p.badgeEn : null,
          featured: featured.has(p.legacyId), sortOrder: products.indexOf(p),
          images: { create: { mediaId: media.id } },
          variants: {
            create: p.sizes.map((s, sortOrder) => ({
              sku: skuOf(p.legacyId, s.label), labelEn: s.label, priceFils: Math.round(s.priceAed * 100), isDefault: s.isDefault, sortOrder, inventory: { create: {} },
            })),
          },
        },
      });
    }
  }, { timeout: 60_000 });
  console.log(`Created ${missing.length} products.`);
} else {
  console.log('Dry run: nothing was written. Add --apply to import.');
}
await db.$disconnect();
