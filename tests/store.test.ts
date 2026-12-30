import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import { queueLowStock, queueReminders } from '../src/modules/notifications/worker.ts';
import { browser, makeProduct, orderPayload, placeOrder, setZone, signedIn, submit } from './helpers.ts';

beforeEach(async () => { await setZone(); });
const coupon = (data: object) => db.coupon.create({ data: { code: `C-${randomUUID().slice(0, 8).toUpperCase()}`, type: 'PERCENT', value: 10, ...data } });

it('limits coupons to their products and highest discount, and makes standard delivery free', async () => {
  const [a, b] = [await makeProduct({ priceFils: 10_000 }), await makeProduct({ priceFils: 50_000 })];
  await setZone({ expressFils: 4_000 });
  const guest = browser();
  const use = async ({ code }: { code: string }, query = '') => { await guest.put('/cart/coupon', { code }).expect(200); return (await guest.get(`/cart?emirate=DUBAI${query}`)).body.data; };
  await guest.post('/cart/items', { variantId: a.variant.id }).expect(200);
  expect((await use(await coupon({ productIds: [b.product.id] }))).coupon.problem).toBe('NOT_ELIGIBLE');
  await guest.post('/cart/items', { variantId: b.variant.id }).expect(200);
  expect((await use(await coupon({ productIds: [a.product.id] }))).totals.discountFils).toBe(1_000);
  expect((await use(await coupon({ maxDiscountFils: 2_000 }))).totals.discountFils).toBe(2_000);
  const free = await coupon({ type: 'FREE_DELIVERY', value: 0 });
  expect((await use(free)).totals).toMatchObject({ shippingFils: 0, totalFils: 60_000 });
  expect(await use(free, '&method=express')).toMatchObject({ coupon: { problem: 'STANDARD_ONLY' }, totals: { shippingFils: 4_000 } });
});

it('holds back orders below the minimum of an emirate', async () => {
  const { variant } = await makeProduct({ priceFils: 10_000 });
  await db.shippingZone.update({ where: { emirate: 'DUBAI' }, data: { minSubtotalFils: 20_000 } });
  const guest = browser();
  await guest.post('/cart/items', { variantId: variant.id }).expect(200);
  expect((await guest.get('/cart?emirate=DUBAI')).body.data).toMatchObject({ belowMinimum: true, canSubmit: false });
  expect((await submit(guest, await orderPayload(guest))).body.error.code).toBe('BELOW_MINIMUM');
  await guest.put(`/cart/items/${variant.id}`, { quantity: 2 }).expect(200);
  expect((await submit(guest, await orderPayload(guest))).status).toBe(201);
  await db.shippingZone.update({ where: { emirate: 'DUBAI' }, data: { minSubtotalFils: null } });
});

it('changes the size of a bag line and keeps it when the other size is sold out', async () => {
  const { product, variant } = await makeProduct();
  const other = await makeProduct();
  const size = (onHand: number) => db.productVariant.create({ data: { productId: product.id, sku: randomUUID(), labelEn: `Size with ${onHand}`, priceFils: 40_000, inventory: { create: { onHand } } } });
  const [big, soldOut] = [await size(5), await size(0)];
  const guest = browser();
  await guest.post('/cart/items', { variantId: variant.id, quantity: 2 }).expect(200);
  const swap = (from: string, variantId: string) => guest.post(`/cart/items/${from}/swap`, { variantId });
  await swap(variant.id, other.variant.id).expect(404);
  await swap(variant.id, soldOut.id).expect(409);
  expect((await swap(variant.id, big.id).expect(200)).body.data.items).toMatchObject([{ variantId: big.id, quantity: 2 }]);
});

it('tells staff once about a size that runs low', async () => {
  await db.storeSetting.create({ data: { key: 'store', value: { contactEmail: 'shop@example.test' } } });
  await queueLowStock();
  const { variant } = await makeProduct({ onHand: 1 });
  expect([await queueLowStock(), await queueLowStock()]).toEqual([1, 0]);
  await db.inventory.update({ where: { variantId: variant.id }, data: { onHand: 50 } });
  expect(await queueLowStock()).toBe(0);
  await db.inventory.update({ where: { variantId: variant.id }, data: { onHand: 0 } });
  expect(await queueLowStock()).toBe(1);
  await browser().post('/contact', { fullName: 'Asker', email: 'asker@example.test', subject: 'Hello', message: 'Do you deliver on Friday?', website: '' });
  expect(await db.notificationJob.count({ where: { type: 'CONTACT_MESSAGE_STAFF', recipient: 'shop@example.test' } })).toBe(1);
  await db.storeSetting.delete({ where: { key: 'store' } });
});

it('repeats, pauses and resumes refill reminders', async () => {
  const { variant } = await makeProduct();
  const c = await signedIn('Reminder');
  await c.put(`/account/reminders/${variant.id}`, { days: 30, repeat: true }).expect(200);
  const { id } = (await c.get('/account/reminders')).body.data[0];
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);
  await (await signedIn('Other')).patch(`/account/reminders/${id}`, { paused: true }).expect(404);
  await c.patch(`/account/reminders/${id}`, { paused: true }).expect(200);
  expect(await queueReminders(day(31))).toBe(0);
  await c.patch(`/account/reminders/${id}`, { paused: false }).expect(200);
  expect([await queueReminders(day(31)), await queueReminders(day(32)), await queueReminders(day(62))]).toEqual([1, 0, 1]);
});

it('edits many products at once and shows their labels', async () => {
  const [a, b] = [await makeProduct(), await makeProduct()];
  const staff = await signedIn('Products', 'PRODUCT_MANAGER');
  await staff.post('/admin/products/bulk', { ids: [a.product.id, b.product.id], set: { bestseller: true } }).expect(200);
  expect((await browser().get(`/products/${a.product.slug}`)).body.data.bestseller).toBe(true);
  await staff.post('/admin/products/bulk', { ids: [a.product.id], set: { status: 'ARCHIVED' } }).expect(200);
  await browser().get(`/products/${a.product.slug}`).expect(404);
});

it('keeps private areas, or the whole store when asked, away from search engines', async () => {
  expect((await browser().get('/robots.txt')).text).toContain('Disallow: /admin');
  await db.storeSetting.create({ data: { key: 'seo', value: { allowIndexing: false } } });
  expect((await browser().get('/robots.txt')).text).toBe('User-agent: *\nDisallow: /\n');
  await db.storeSetting.delete({ where: { key: 'seo' } });
});

it('shows cost prices only to people who set prices, and never in the store', async () => {
  const { product, variant } = await makeProduct();
  const costs = async (role: 'PRODUCT_MANAGER' | 'INVENTORY_MANAGER' | 'MARKETING_MANAGER') => JSON.stringify((await (await signedIn(role, role)).get('/admin/products?limit=100').expect(200)).body).includes('costFils');
  expect([await costs('PRODUCT_MANAGER'), await costs('INVENTORY_MANAGER'), await costs('MARKETING_MANAGER')]).toEqual([true, false, false]);
  await (await signedIn('Products', 'PRODUCT_MANAGER')).patch(`/admin/variants/${variant.id}`, { costFils: 6_000 }).expect(200);
  expect((await browser().get(`/products/${product.slug}`)).text).not.toContain('costFils');
});

it('reports by filter, exports every table and hides figures from roles without access', async () => {
  const [a, b] = [await makeProduct({ priceFils: 11_100 }), await makeProduct()];
  await placeOrder(browser(), a.variant.id);
  await placeOrder(browser(), b.variant.id);
  const staff = await signedIn('Owner', 'OWNER');
  const range = 'from=2020-01-01&to=2020-12-31'.replaceAll('2020', String(new Date().getFullYear()));
  const { data } = (await staff.get(`/admin/reports/sales?${range}&product=${a.product.id}`).expect(200)).body;
  expect(data).toMatchObject({ days: [{ orders: 1, requestedFils: 13_600, paidFils: 0 }], products: [{ quantity: 1, valueFils: 11_100 }], statuses: [{ status: 'REQUESTED', orders: 1 }] });
  for (const table of ['days', 'products', 'emirates', 'statuses', 'requests', 'coupons', 'people', 'lowStock']) {
    expect((await staff.get(`/admin/reports/sales?${range}&csv=${table}`).expect(200)).headers['content-disposition']).toContain(`${table}-`);
  }
  expect((await staff.get('/admin/dashboard').expect(200)).body.data).toMatchObject({ products: { published: expect.any(Number) }, last30Days: { paidFils: 0 } });
  expect((await (await signedIn('Support', 'CUSTOMER_SUPPORT')).get('/admin/dashboard').expect(200)).body.data).toMatchObject({ products: null, recentActivity: null });
});
