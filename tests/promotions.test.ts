import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import type { Coupon, Offer } from '../src/generated/prisma/client.ts';
import { applyPromotions, bestOffer, type PromoLine } from '../src/modules/promotions/promotions.ts';
import { browser, makeProduct, orderPayload, placeOrder, setZone, signedIn, submit } from './helpers.ts';

const line = (id: string, unitPriceFils: number, quantity = 1): PromoLine => ({ variantId: id, productId: `p-${id}`, categoryId: 'cat', collectionIds: [], unitPriceFils, quantity });
const offer = (percentOff: number, scope: Offer['scope'] = 'ALL', targetId: string | null = null): Offer => ({ id: randomUUID(), nameEn: 'Offer', nameAr: null, percentOff, scope, targetId, startsAt: null, endsAt: null, active: true, createdAt: new Date() });
const coupon = (o: Partial<Coupon> = {}): Coupon => ({ id: randomUUID(), code: 'WELCOME', description: null, maxDiscountFils: null, productIds: [], categoryIds: [], type: 'PERCENT', value: 10, minSubtotalFils: 0, maxUses: null, maxPerCustomer: null, combinesWithOffers: false, startsAt: null, endsAt: null, active: true, createdAt: new Date(), ...o });
const amounts = (r: ReturnType<typeof applyPromotions>) => r.discounts.map((d) => [d.kind, d.amountFils]);

describe('promotion rules', () => {
  it('uses only the best offer per product', () => {
    expect(bestOffer([offer(10), offer(25, 'PRODUCT', 'p-a'), offer(50, 'PRODUCT', 'p-b')], line('a', 100))?.percentOff).toBe(25);
  });
  it('gives bundle units the bundle price and only the remaining units the offer', () => {
    const bundle = { nameEn: 'Set', nameAr: null, discountFils: 3_000, items: [{ variantId: 'a', quantity: 1 }, { variantId: 'b', quantity: 1 }] };
    expect(amounts(applyPromotions([line('a', 10_000, 3), line('b', 20_000, 1)], [bundle], [offer(10)], null))).toEqual([['BUNDLE', 3_000], ['OFFER', 2_000]]);
  });
  it('gives a set with a choice for every group of different items, and spreads each saving over its lines', () => {
    const set = { nameEn: 'Samples', nameAr: null, discountFils: 1_000, chooseCount: 2, items: ['a', 'b', 'c'].map((variantId) => ({ variantId, quantity: 1 })) };
    expect(amounts(applyPromotions([line('a', 3_000, 5)], [set], [], null))).toEqual([]);
    expect(amounts(applyPromotions([line('a', 3_000, 2), line('b', 3_000), line('c', 3_000)], [set], [], null))).toEqual([['BUNDLE', 2_000]]);
    const mixed = applyPromotions([line('a', 3_000), line('b', 1_000), line('z', 5_000)], [set], [], coupon());
    expect(amounts(mixed)).toEqual([['BUNDLE', 1_000], ['COUPON', 500]]);
    expect([...mixed.net]).toEqual([['a', 2_250], ['b', 750], ['z', 4_500]]);
  });
  it('keeps a coupon away from already reduced items unless it combines', () => {
    const lines = [line('a', 10_000), line('b', 20_000)];
    const offers = [offer(20, 'PRODUCT', 'p-a')];
    expect(amounts(applyPromotions(lines, [], offers, coupon()))).toEqual([['OFFER', 2_000], ['COUPON', 2_000]]);
    expect(amounts(applyPromotions(lines, [], offers, coupon({ combinesWithOffers: true })))).toEqual([['OFFER', 2_000], ['COUPON', 2_800]]);
  });
  it('checks the minimum after automatic discounts and never goes below zero', () => {
    expect(applyPromotions([line('a', 10_000)], [], [offer(10)], coupon({ minSubtotalFils: 9_001, combinesWithOffers: true })).couponProblem).toBe('MINIMUM_NOT_MET');
    expect(amounts(applyPromotions([line('a', 10_000)], [], [], coupon({ type: 'FIXED', value: 99_999 })))).toEqual([['COUPON', 10_000]]);
  });
});

describe('coupons at checkout', () => {
  beforeEach(async () => { await setZone(); });
  const makeCoupon = (data: Partial<Coupon> = {}) => db.coupon.create({ data: { code: `C-${randomUUID().slice(0, 8).toUpperCase()}`, type: 'PERCENT', value: 10, ...data } });

  it('applies, stores and releases a coupon with the order', async () => {
    const { variant } = await makeProduct();
    const code = await makeCoupon({ maxUses: 1 });
    const guest = browser();
    await guest.post('/cart/items', { variantId: variant.id });
    await guest.put('/cart/coupon', { code: 'NOPE' }).expect(400);
    const cart = await guest.put('/cart/coupon', { code: code.code.toLowerCase() }).expect(200);
    expect(cart.body.data.totals).toMatchObject({ subtotalFils: 28_000, discountFils: 2_800 });
    const order = await placeOrder(guest, null);
    expect(order).toMatchObject({ couponCode: code.code, discountFils: 2_800, totalFils: 27_700 });
    await browser().put('/cart/coupon', { code: code.code }).expect(400);
    const staff = await signedIn('Staff', 'ADMIN');
    await staff.post(`/admin/orders/${order.id}/status`, { status: 'CANCELLED', reason: 'Test' }).expect(200);
    await browser().put('/cart/coupon', { code: code.code }).expect(200);
  });

  it('never exceeds the usage limit when orders arrive together', async () => {
    const { variant } = await makeProduct();
    const code = await makeCoupon({ maxUses: 1 });
    const buyers = await Promise.all([1, 2, 3].map(async () => {
      const b = browser();
      await b.post('/cart/items', { variantId: variant.id }).expect(200);
      await b.put('/cart/coupon', { code: code.code }).expect(200);
      return { b, payload: await orderPayload(b) };
    }));
    const results = await Promise.all(buyers.map(({ b, payload }) => submit(b, payload)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await db.couponRedemption.count({ where: { couponId: code.id } })).toBe(1);
  });

  it('limits uses per customer by email', async () => {
    const { variant } = await makeProduct();
    const code = await makeCoupon({ maxPerCustomer: 1 });
    const order = async () => {
      const b = browser();
      await b.post('/cart/items', { variantId: variant.id }).expect(200);
      await b.put('/cart/coupon', { code: code.code }).expect(200);
      return submit(b, { ...(await orderPayload(b)), customer: { fullName: 'Same', email: 'same@example.test', phone: '+971501234567' } });
    };
    expect((await order()).status).toBe(201);
    expect((await order()).body.error.code).toBe('COUPON_LIMIT');
  });

  it('shows the same offer price on the product and in the bag', async () => {
    const { product, variant } = await makeProduct({ priceFils: 28_000 });
    const staff = await signedIn('Marketing', 'MARKETING_MANAGER');
    const body = { nameEn: 'Launch', nameAr: null, percentOff: 15, scope: 'PRODUCT', targetId: product.id, startsAt: null, endsAt: null, active: true };
    await staff.post('/admin/offers', { ...body, targetId: null }).expect(400);
    await staff.post('/admin/offers', body).expect(201);
    const guest = browser();
    const shown = (await guest.get(`/products/${product.slug}`)).body.data.variants[0].offerPriceFils;
    const { totals } = (await guest.post('/cart/items', { variantId: variant.id })).body.data;
    expect(shown).toBe(23_800);
    expect(totals.subtotalFils - totals.discountFils).toBe(shown);
  });

  it('sells a bundle for less and refuses a saving above its value', async () => {
    const [a, b] = [await makeProduct({ priceFils: 10_000 }), await makeProduct({ priceFils: 5_000 })];
    const staff = await signedIn('Marketing', 'MARKETING_MANAGER');
    const body = { slug: `set-${randomUUID()}`, nameEn: 'Set', nameAr: null, descriptionEn: null, descriptionAr: null, discountFils: 2_000, sortOrder: 0, active: true, items: [a, b].map((p) => ({ variantId: p.variant.id, quantity: 1 })) };
    await staff.post('/admin/bundles', { ...body, discountFils: 15_000 }).expect(400);
    const { id } = (await staff.post('/admin/bundles', body).expect(201)).body.data;
    const guest = browser();
    expect((await guest.get('/bundles')).body.data.find((x: { id: string }) => x.id === id)).toMatchObject({ valueFils: 15_000, priceFils: 13_000 });
    expect((await guest.post(`/bundles/${id}/add`)).body.data.totals).toMatchObject({ subtotalFils: 15_000, discountFils: 2_000 });
  });
});

it('sells a sample set of the items the customer picked', async () => {
  const [a, b, c] = [await makeProduct({ priceFils: 2_000 }), await makeProduct({ priceFils: 3_000 }), await makeProduct({ priceFils: 4_000 })];
  const staff = await signedIn('Marketing', 'MARKETING_MANAGER');
  const body = { slug: `samples-${randomUUID()}`, nameEn: 'Pick two', nameAr: null, descriptionEn: null, descriptionAr: null, discountFils: 500, chooseCount: 2, sortOrder: 0, active: true, items: [a, b, c].map((p) => ({ variantId: p.variant.id, quantity: 1 })) };
  await staff.post('/admin/bundles', { ...body, chooseCount: 3 }).expect(400);
  await staff.post('/admin/bundles', { ...body, discountFils: 5_000 }).expect(400);
  const { id } = (await staff.post('/admin/bundles', body).expect(201)).body.data;
  const shown = ((await browser().get('/bundles').expect(200)).body.data as { id: string }[]).find((s) => s.id === id);
  expect(shown).toMatchObject({ chooseCount: 2, valueFils: 5_000, priceFils: 4_500 });
  const guest = browser();
  const add = (...variantIds: string[]) => guest.post(`/bundles/${id}/add`, { variantIds });
  await add(a.variant.id).expect(400);
  await add(a.variant.id, a.variant.id).expect(400);
  await add(a.variant.id, randomUUID()).expect(400);
  expect((await add(a.variant.id, c.variant.id).expect(200)).body.data.totals).toMatchObject({ subtotalFils: 6_000, discountFils: 500 });
  await staff.delete(`/admin/bundles/${id}`).expect(200);
});
