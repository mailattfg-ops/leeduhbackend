import type { Coupon, Offer } from '../../generated/prisma/client.ts';

export interface PromoLine {
  variantId: string;
  productId: string;
  categoryId: string;
  collectionIds: string[];
  unitPriceFils: number;
  quantity: number;
}
export interface PromoBundle {
  nameEn: string;
  nameAr: string | null;
  discountFils: number;
  items: { variantId: string; quantity: number }[];
}
export interface Discount {
  kind: 'BUNDLE' | 'OFFER' | 'COUPON';
  nameEn: string;
  nameAr: string | null;
  amountFils: number;
}
export type PromoTarget = Pick<PromoLine, 'productId' | 'categoryId' | 'collectionIds'>;

const applies = (o: Offer, t: PromoTarget) =>
  o.scope === 'ALL' || o.targetId === t.productId || o.targetId === t.categoryId || t.collectionIds.includes(o.targetId ?? '');
const percentOf = (fils: number, percent: number) => Math.round((fils * percent) / 100);

/** Offers never add up: each product gets the single best one. */
export function bestOffer(offers: Offer[], target: PromoTarget): Offer | null {
  return offers.filter((o) => applies(o, target)).toSorted((a, b) => b.percentOff - a.percentOff || a.id.localeCompare(b.id))[0] ?? null;
}
export const offerPrice = (priceFils: number, offer: Offer | null) => (offer ? priceFils - percentOf(priceFils, offer.percentOff) : priceFils);

/**
 * Order of application: complete bundles first, then the best offer on units no bundle used, then the
 * coupon. Unless a coupon combines with offers, it only discounts units with no other reduction.
 */
export function applyPromotions(lines: PromoLine[], bundles: PromoBundle[], offers: Offer[], coupon: Coupon | null): { discounts: Discount[]; couponProblem: string | null } {
  const discounts: Discount[] = [];
  const left = new Map(lines.map((l) => [l.variantId, l.quantity]));
  const price = new Map(lines.map((l) => [l.variantId, l.unitPriceFils]));

  for (const b of bundles) {
    if (!b.items.length) continue;
    const sets = Math.min(...b.items.map((i) => Math.floor((left.get(i.variantId) ?? 0) / i.quantity)));
    if (sets < 1) continue;
    for (const i of b.items) left.set(i.variantId, (left.get(i.variantId) ?? 0) - sets * i.quantity);
    const setValue = b.items.reduce((sum, i) => sum + (price.get(i.variantId) ?? 0) * i.quantity, 0);
    discounts.push({ kind: 'BUNDLE', nameEn: b.nameEn, nameAr: b.nameAr, amountFils: sets * Math.min(b.discountFils, setValue) });
  }

  let undiscounted = 0;
  const byOffer = new Map<string, Discount>();
  for (const l of lines) {
    const units = left.get(l.variantId) ?? 0;
    const offer = bestOffer(offers, l);
    if (!offer) {
      undiscounted += units * l.unitPriceFils;
      continue;
    }
    const entry = byOffer.get(offer.id) ?? { kind: 'OFFER', nameEn: offer.nameEn, nameAr: offer.nameAr, amountFils: 0 };
    entry.amountFils += units * percentOf(l.unitPriceFils, offer.percentOff);
    byOffer.set(offer.id, entry);
  }
  discounts.push(...[...byOffer.values()].filter((d) => d.amountFils > 0));
  if (!coupon) return { discounts, couponProblem: null };

  const subtotal = lines.reduce((sum, l) => sum + l.unitPriceFils * l.quantity, 0);
  const remaining = subtotal - discounts.reduce((sum, d) => sum + d.amountFils, 0);
  if (remaining < coupon.minSubtotalFils) return { discounts, couponProblem: 'MINIMUM_NOT_MET' };
  const base = coupon.combinesWithOffers ? remaining : undiscounted;
  const amountFils = coupon.type === 'PERCENT' ? percentOf(base, coupon.value) : Math.min(coupon.value, base);
  if (amountFils < 1) return { discounts, couponProblem: 'NOT_COMBINABLE' };
  discounts.push({ kind: 'COUPON', nameEn: coupon.code, nameAr: null, amountFils });
  return { discounts, couponProblem: null };
}
