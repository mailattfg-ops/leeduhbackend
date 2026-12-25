import type { Offer, Prisma } from '../../generated/prisma/client.ts';
import { srcSet } from '../media/media.service.ts';
import { bestOffer, offerPrice } from '../promotions/promotions.ts';
import { availableStock } from '../shopper/shopper.service.ts';

export const productInclude = {
  category: true,
  collections: { include: { collection: true } },
  images: { include: { media: true }, orderBy: { sortOrder: 'asc' } },
  variants: { include: { inventory: true, image: true }, orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.ProductInclude;
type FullProduct = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

/** Explicit allow-list: cost prices, exact stock and internal ids of other systems never leave through here. */
export function toPublicProduct(p: FullProduct, offers: Offer[]) {
  const offer = bestOffer(offers, { productId: p.id, categoryId: p.categoryId, collectionIds: p.collections.map((c) => c.collectionId) });
  return {
    id: p.id, slug: p.slug, format: p.format,
    category: { slug: p.category.slug, nameEn: p.category.nameEn, nameAr: p.category.nameAr },
    collections: p.collections.filter((c) => c.collection.active).map((c) => c.collection.slug),
    nameEn: p.nameEn, nameAr: p.nameAr, subtitleEn: p.subtitleEn, subtitleAr: p.subtitleAr,
    descriptionEn: p.descriptionEn, descriptionAr: p.descriptionAr, familyEn: p.familyEn, familyAr: p.familyAr,
    topNotesEn: p.topNotesEn, topNotesAr: p.topNotesAr, heartNotesEn: p.heartNotesEn, heartNotesAr: p.heartNotesAr,
    baseNotesEn: p.baseNotesEn, baseNotesAr: p.baseNotesAr, color: p.color, highlight: p.highlight,
    badgeEn: p.badgeEn, badgeAr: p.badgeAr, featured: p.featured, bestseller: p.bestseller, newArrival: p.newArrival, offer: offer && { nameEn: offer.nameEn, nameAr: offer.nameAr, percentOff: offer.percentOff }, seoTitle: p.seoTitle, seoDescription: p.seoDescription, seoTitleAr: p.seoTitleAr, seoDescriptionAr: p.seoDescriptionAr,
    images: p.images.map(({ media }) => ({ url: media.url, srcSet: srcSet(media), width: media.width, height: media.height, altEn: media.altEn, altAr: media.altAr })),
    variants: p.variants
      .filter((v) => v.active)
      .map((v) => {
        const available = availableStock(v.inventory);
        return {
          id: v.id, sku: v.sku, labelEn: v.labelEn, labelAr: v.labelAr, priceFils: v.priceFils, compareAtFils: v.compareAtFils,
          offerPriceFils: offer ? offerPrice(v.priceFils, offer) : null,
          imageUrl: v.image?.url ?? null, isDefault: v.isDefault, inStock: available > 0, lowStock: available > 0 && available <= (v.inventory?.lowStockThreshold ?? 0),
        };
      }),
  };
}
