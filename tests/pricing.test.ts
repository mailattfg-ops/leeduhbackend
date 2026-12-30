import { describe, expect, it } from 'vitest';
import { calculateTotals } from '../src/modules/orders/pricing.ts';
import { settingSchemas } from '../src/modules/settings/settings.service.ts';

const unset = settingSchemas.tax.parse({});
const registered = (pricesIncludeVat: boolean) => settingSchemas.tax.parse({ status: 'REGISTERED', trn: '1'.repeat(15), legalName: 'Test LLC', pricesIncludeVat });
const zone = { emirate: 'DUBAI', enabled: true, standardFils: 2_500, expressFils: 4_000, freeThresholdFils: 50_000, minDays: 1, maxDays: 2, minSubtotalFils: null, restrictionsEn: null, restrictionsAr: null } as const;
const goods = (unitPriceFils: number, quantity = 1) => [{ variantId: 'v', unitPriceFils, quantity }];

describe('order totals', () => {
  it.each([[49_999, 2_500], [50_000, 0], [50_001, 0]])('goods of %i fils cost %i to deliver around the free threshold', (price, shipping) => {
    expect(calculateTotals(goods(price), unset, zone).shippingFils).toBe(shipping);
  });
  it('checks the free threshold after discounts and never makes express free', () => {
    expect(calculateTotals(goods(50_000), unset, zone, 'standard', 1).shippingFils).toBe(2_500);
    expect(calculateTotals(goods(90_000), unset, zone, 'express').shippingFils).toBe(4_000);
  });
  it('charges delivery at any value when no threshold is set', () => {
    expect(calculateTotals(goods(900_000), unset, { ...zone, freeThresholdFils: null }).shippingFils).toBe(2_500);
  });
  it('treats missing or disabled zones as unavailable, not free', () => {
    expect(calculateTotals(goods(100), unset, null).shippingFils).toBeNull();
    expect(calculateTotals(goods(100), unset, { ...zone, enabled: false }).shippingFils).toBeNull();
    expect(calculateTotals(goods(100), unset, { ...zone, expressFils: null }, 'express').shippingFils).toBeNull();
  });
  it('claims no VAT until the merchant is configured', () => {
    expect(calculateTotals(goods(10_000), unset, zone)).toMatchObject({ vatFils: null, totalFils: 12_500 });
    expect(calculateTotals(goods(10_000), settingSchemas.tax.parse({ status: 'NOT_REGISTERED' }), zone)).toMatchObject({ vatFils: 0, totalFils: 12_500 });
  });
  it('extracts inclusive VAT and adds exclusive VAT, rounding to whole fils', () => {
    expect(calculateTotals(goods(55_000), registered(true), zone)).toMatchObject({ vatFils: 2_619, totalFils: 55_000 });
    expect(calculateTotals(goods(55_010), registered(false), zone)).toMatchObject({ vatFils: 2_751, totalFils: 57_761 });
  });
  it('caps discounts at the subtotal and ignores negative ones', () => {
    expect(calculateTotals(goods(1_000), unset, zone, 'standard', 5_000)).toMatchObject({ discountFils: 1_000, totalFils: 2_500 });
    expect(calculateTotals(goods(1_000), unset, zone, 'standard', -5)).toMatchObject({ discountFils: 0 });
  });
  it('refuses a registered tax status without a TRN', () => {
    expect(settingSchemas.tax.safeParse({ status: 'REGISTERED' }).success).toBe(false);
  });
  it('counts no VAT on zero-rated and exempt goods', () => {
    const lines = [...goods(10_500), { variantId: 'x', unitPriceFils: 20_000, quantity: 1 }];
    expect(calculateTotals(lines, registered(true), null, 'standard', 0, false, 20_000)).toMatchObject({ vatFils: 500, totalFils: 30_500 });
    expect(calculateTotals(lines, registered(false), null, 'standard', 0, false, 20_000)).toMatchObject({ vatFils: 525, totalFils: 31_025 });
  });
});
