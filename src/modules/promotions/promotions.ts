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
/** Shares an amount over parts in proportion; the last part takes the rounding, so nothing is lost. */
export function allocate(amount: number, parts: number[]) {
  const total = parts.reduce((a, b) => a + b, 0);
  let left = amount;
  return parts.map((part, i) => {
    const share = i === parts.length - 1 ? left : total ? Math.round((amount * part) / total) : 0;
    left -= share;
    return share;
  });
}
const covers = (c: Coupon, l: PromoLine) => (!c.productIds.length && !c.categoryIds.length) || c.productIds.includes(l.productId) || c.categoryIds.includes(l.categoryId);
const percentOf = (fils: number, percent: number) => Math.round((fils * percent) / 100);

/** Offers never add up: each product gets the single best one. */
export function bestOffer(offers: Offer[], target: PromoTarget): Offer | null {
  return offers.filter((o) => applies(o, target)).toSorted((a, b) => b.percentOff - a.percentOff || a.id.localeCompare(b.id))[0] ?? null;
}
export const offerPrice = (priceFils: number, offer: Offer | null) => (offer ? priceFils - percentOf(priceFils, offer.percentOff) : priceFils);

/**
 * Order of application: complete bundles first, then the best offer on units no bundle used, then the
 * coupon. Unless a coupon combines with offers, it only discounts units with no other reduction.
 * A coupon for certain products or categories never reduces the price of anything else.
 */
export function applyPromotions(lines: PromoLine[], bundles: PromoBundle[], offers: Offer[], coupon: Coupon | null): { discounts: Discount[]; couponProblem: 'MINIMUM_NOT_MET' | 'NOT_COMBINABLE' | 'NOT_ELIGIBLE' | null; freeDelivery: boolean } {
  const discounts: Discount[] = [];
  const left = new Map(lines.map((l) => [l.variantId, l.quantity]));
  const price = new Map(lines.map((l) => [l.variantId, l.unitPriceFils]));
  /** What each line still costs after the reductions so far. */
  const net = new Map(lines.map((l) => [l.variantId, l.unitPriceFils * l.quantity]));
  const reduce = (variantId: string, fils: number) => net.set(variantId, (net.get(variantId) ?? 0) - fils);

  for (const b of bundles) {
    if (!b.items.length) continue;
    const sets = Math.min(...b.items.map((i) => Math.floor((left.get(i.variantId) ?? 0) / i.quantity)));
    if (sets < 1) continue;
    for (const i of b.items) left.set(i.variantId, (left.get(i.variantId) ?? 0) - sets * i.quantity);
    const values = b.items.map((i) => (price.get(i.variantId) ?? 0) * i.quantity);
    const amountFils = sets * Math.min(b.discountFils, values.reduce((sum, v) => sum + v, 0));
    allocate(amountFils, values).forEach((fils, n) => reduce(b.items[n]?.variantId ?? '', fils));
    discounts.push({ kind: 'BUNDLE', nameEn: b.nameEn, nameAr: b.nameAr, amountFils });
  }

  let undiscounted = 0;
  const byOffer = new Map<string, Discount>();
  for (const l of lines) {
    const units = left.get(l.variantId) ?? 0;
    const offer = bestOffer(offers, l);
    if (!offer) {
      if (coupon && covers(coupon, l)) undiscounted += units * l.unitPriceFils;
      continue;
    }
    const entry = byOffer.get(offer.id) ?? { kind: 'OFFER', nameEn: offer.nameEn, nameAr: offer.nameAr, amountFils: 0 };
    const off = units * percentOf(l.unitPriceFils, offer.percentOff);
    entry.amountFils += off;
    reduce(l.variantId, off);
    byOffer.set(offer.id, entry);
  }
  discounts.push(...[...byOffer.values()].filter((d) => d.amountFils > 0));
  const done = (couponProblem: 'MINIMUM_NOT_MET' | 'NOT_COMBINABLE' | 'NOT_ELIGIBLE' | null, freeDelivery = false) => ({ discounts, couponProblem, freeDelivery });
  if (!coupon) return done(null);

  const sum = (of: PromoLine[]) => of.reduce((n, l) => n + (net.get(l.variantId) ?? 0), 0);
  if (sum(lines) < coupon.minSubtotalFils) return done('MINIMUM_NOT_MET');
  const eligible = lines.filter((l) => covers(coupon, l));
  if (!eligible.length) return done('NOT_ELIGIBLE');
  if (coupon.type === 'FREE_DELIVERY') return !coupon.combinesWithOffers && discounts.length ? done('NOT_COMBINABLE') : done(null, true);
  const base = coupon.combinesWithOffers ? sum(eligible) : undiscounted;
  const amountFils = Math.min(coupon.type === 'PERCENT' ? percentOf(base, coupon.value) : Math.min(coupon.value, base), coupon.maxDiscountFils ?? Infinity);
  if (amountFils < 1) return done('NOT_COMBINABLE');
  discounts.push({ kind: 'COUPON', nameEn: coupon.code, nameAr: null, amountFils });
  return done(null);
}
