import { roundedShare } from '../../common/money.ts';
import { sha256 } from '../../common/tokens.ts';
import type { ShippingZone } from '../../generated/prisma/client.ts';
import type { Setting } from '../settings/settings.service.ts';

export interface PriceLine {
  variantId: string;
  unitPriceFils: number;
  quantity: number;
}
export type DeliveryMethod = 'standard' | 'express';

export interface Totals {
  subtotalFils: number;
  discountFils: number;
  /** Null until an emirate with a configured rate is chosen. */
  shippingFils: number | null;
  /** Null while the merchant's VAT status is unconfigured. */
  vatFils: number | null;
  pricesIncludeVat: boolean;
  totalFils: number;
}

/**
 * The only place order money is calculated: bag, review, submission and documents all use it.
 * untaxedGoods is what zero-rated and exempt lines cost after discounts; no VAT is counted on it.
 */
export function calculateTotals(lines: PriceLine[], tax: Setting<'tax'>, zone?: ShippingZone | null, method: DeliveryMethod = 'standard', requestedDiscount = 0, freeDelivery = false, untaxedGoods = 0): Totals {
  const subtotalFils = lines.reduce((sum, l) => sum + l.unitPriceFils * l.quantity, 0);
  const discountFils = Math.min(Math.max(requestedDiscount, 0), subtotalFils);
  const goods = subtotalFils - discountFils;
  const shippingFils = zone?.enabled ? (freeDelivery && method === 'standard' ? 0 : shippingCharge(goods, zone, method)) : null;
  const gross = goods + (shippingFils ?? 0);

  const { status, rateBps, pricesIncludeVat, deliveryTaxed } = tax;
  const taxable = (deliveryTaxed ? gross : goods) - untaxedGoods;
  const taxed = status === 'REGISTERED';
  let vatFils: number | null = null;
  if (status === 'NOT_REGISTERED') vatFils = 0;
  if (taxed) vatFils = pricesIncludeVat ? roundedShare(taxable, rateBps, 10_000 + rateBps) : roundedShare(taxable, rateBps);

  return { subtotalFils, discountFils, shippingFils, vatFils, pricesIncludeVat, totalFils: gross + (taxed && !pricesIncludeVat ? (vatFils ?? 0) : 0) };
}

/** Free delivery applies to standard delivery when goods after discounts reach the threshold (inclusive). */
export function shippingCharge(goodsFils: number, zone: ShippingZone, method: DeliveryMethod): number | null {
  if (method === 'express') return zone.expressFils;
  if (zone.freeThresholdFils !== null && goodsFils >= zone.freeThresholdFils) return 0;
  return zone.standardFils;
}

/** Fingerprint of what the customer reviewed; a mismatch at submission forces another review. */
export const quoteHash = (lines: PriceLine[], totals: Totals) =>
  sha256(JSON.stringify([lines.map((l) => [l.variantId, l.unitPriceFils, l.quantity]).sort(), totals]));
