import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import { expireReservations } from '../src/modules/orders/order.service.ts';
import { browser, makeProduct, orderPayload, placeOrder, setZone, signedIn, stock, submit } from './helpers.ts';

beforeEach(async () => {
  await setZone();
});

describe('order requests', () => {
  it('stores the real guest name, reserves stock, empties the bag and stays unpaid', async () => {
    const { variant } = await makeProduct();
    const guest = browser();
    const order = await placeOrder(guest, variant.id, 'Fatima Unique-Name');
    expect(order).toMatchObject({ customerName: 'Fatima Unique-Name', recipientName: 'Recipient Person', status: 'REQUESTED', financialStatus: 'UNPAID', subtotalFils: 28_000, shippingFils: 2_500, totalFils: 30_500 });
    expect(await stock(variant.id)).toEqual({ onHand: 10, reserved: 1, allocated: 0 });
    expect((await guest.get('/cart')).body.data.items).toEqual([]);
    await guest.get(`/orders/${order.reference}`).expect(200);
    const staff = await signedIn('Staff', 'ORDER_MANAGER');
    expect((await staff.get(`/admin/orders?search=${order.reference}`)).body.data[0].customerName).toBe('Fatima Unique-Name');
  });

  it('creates one order when the same submission arrives several times at once', async () => {
    const { variant } = await makeProduct();
    const guest = browser();
    await guest.post('/cart/items', { variantId: variant.id }).expect(200);
    const [payload, key] = [await orderPayload(guest), randomUUID()];
    const results = await Promise.all([1, 2, 3].map(() => submit(guest, payload, key)));
    expect(new Set(results.map((r) => r.body.data.reference)).size).toBe(1);
    expect((await stock(variant.id)).reserved).toBe(1);
    const order = await db.order.findUniqueOrThrow({ where: { reference: results[0]?.body.data.reference } });
    expect(await db.notificationJob.count({ where: { dedupeKey: { endsWith: order.id } } })).toBe(1);
    const changed = await submit(guest, { ...payload, deliveryMethod: 'express' }, key).expect(409);
    expect(changed.body.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('sells the last unit to exactly one of several simultaneous customers', async () => {
    const { variant } = await makeProduct({ onHand: 1 });
    const buyers = await Promise.all([1, 2, 3, 4].map(async () => {
      const b = browser();
      await b.post('/cart/items', { variantId: variant.id }).expect(200);
      return { b, payload: await orderPayload(b) };
    }));
    const results = await Promise.all(buyers.map(({ b, payload }) => submit(b, payload)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await stock(variant.id)).toEqual({ onHand: 1, reserved: 1, allocated: 0 });
  });

  it('asks for another review when a price changes and ignores browser-supplied prices', async () => {
    const { variant } = await makeProduct();
    const guest = browser();
    await guest.post('/cart/items', { variantId: variant.id, priceFils: 1 }).expect(200);
    const stale = await orderPayload(guest);
    await db.productVariant.update({ where: { id: variant.id }, data: { priceFils: 31_000 } });
    expect((await submit(guest, stale).expect(409)).body.error.code).toBe('QUOTE_CHANGED');
    expect((await stock(variant.id)).reserved).toBe(0);
    await submit(guest, { ...(await orderPayload(guest)), totalFils: 1 }).expect(201);
    expect((await db.order.findFirstOrThrow({ orderBy: { createdAt: 'desc' } })).totalFils).toBe(33_500);
  });

  it('refuses unconfigured delivery, bad addresses and quantities above stock', async () => {
    const { variant } = await makeProduct({ onHand: 2 });
    const guest = browser();
    await guest.post('/cart/items', { variantId: variant.id, quantity: 3 }).expect(409);
    await guest.post('/cart/items', { variantId: variant.id, quantity: 2 }).expect(200);
    const payload = await orderPayload(guest);
    const elsewhere = await submit(guest, { ...payload, address: { ...payload.address, emirate: 'AJMAN' } }).expect(400);
    expect(elsewhere.body.error.code).toBe('DELIVERY_UNAVAILABLE');
    const bad = await submit(guest, { ...payload, address: { ...payload.address, area: ' ' } }).expect(400);
    expect(bad.body.error.details[0].path).toBe('address.area');
  });
});

describe('stock lifecycle', () => {
  it('returns stock exactly once when expiry runs twice at the same time', async () => {
    const { variant } = await makeProduct({ onHand: 1 });
    const order = await placeOrder(browser(), variant.id);
    const later = new Date(Date.now() + 200 * 3_600_000);
    await Promise.all([expireReservations(later), expireReservations(later)]);
    await expireReservations(later);
    expect(await stock(variant.id)).toEqual({ onHand: 1, reserved: 0, allocated: 0 });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('EXPIRED');
    expect(await db.stockMovement.count({ where: { orderId: order.id, type: 'RELEASE' } })).toBe(1);
  });

  it('holds confirmed stock without expiry and releases it on cancellation', async () => {
    const { variant } = await makeProduct();
    const staff = await signedIn('Staff', 'ORDER_MANAGER');
    const order = await placeOrder(browser(), variant.id);
    const change = (status: string, reason?: string) => staff.post(`/admin/orders/${order.id}/status`, { status, reason });
    await change('CONFIRMED').expect(200);
    await expireReservations(new Date(Date.now() + 200 * 3_600_000));
    expect(await stock(variant.id)).toEqual({ onHand: 10, reserved: 0, allocated: 1 });
    await change('CANCELLED').expect(400);
    await change('CANCELLED', 'Customer asked').expect(200);
    await change('CANCELLED', 'Again').expect(409);
    expect(await stock(variant.id)).toEqual({ onHand: 10, reserved: 0, allocated: 0 });
  });

  it('records adjustments and never cuts into stock held for orders', async () => {
    const { variant } = await makeProduct({ onHand: 3 });
    await placeOrder(browser(), variant.id);
    const staff = await signedIn('Stock', 'INVENTORY_MANAGER');
    const adjust = (delta: number) => staff.post(`/admin/variants/${variant.id}/stock-adjustments`, { delta, reason: 'Stock count' });
    await adjust(-3).expect(409);
    await adjust(-2).expect(200);
    await adjust(5).expect(200);
    const { body } = await staff.get(`/admin/variants/${variant.id}/stock-movements`).expect(200);
    expect(body.data[0]).toMatchObject({ type: 'ADJUSTMENT', quantity: 5, onHandAfter: 6, actorId: staff.id });
  });
});

describe('payment restrictions', () => {
  it('gives nobody, including the owner, a way to mark paid, process or ship an unpaid order', async () => {
    const { variant } = await makeProduct();
    const owner = await signedIn('Owner', 'OWNER');
    const order = await placeOrder(browser(), variant.id);
    const url = `/admin/orders/${order.id}/status`;
    await owner.post(url, { status: 'CONFIRMED', financialStatus: 'PAID' }).expect(400);
    await owner.post(url, { status: 'CONFIRMED' }).expect(200);
    expect((await owner.post(url, { status: 'PROCESSING' }).expect(409)).body.error.code).toBe('PAYMENT_REQUIRED');
    await expect(db.order.update({ where: { id: order.id }, data: { fulfillmentStatus: 'SHIPPED' } })).rejects.toThrow(/unpaid_not_fulfilled/);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).financialStatus).toBe('UNPAID');
  });
});

describe('bag and wishlist', () => {
  it('merges a guest bag and wishlist into the account at login', async () => {
    const [a, b] = [await makeProduct(), await makeProduct()];
    const user = await signedIn();
    await user.post('/cart/items', { variantId: a.variant.id, quantity: 2 }).expect(200);
    await user.post('/auth/logout').expect(200);
    await user.post('/cart/items', { variantId: a.variant.id }).expect(200);
    await user.post('/cart/items', { variantId: b.variant.id }).expect(200);
    await user.put(`/wishlist/${b.product.id}`).expect(200);
    await user.post('/auth/login', { email: user.email, password: 'correct-horse-battery' }).expect(200);
    const { body } = await user.get('/cart').expect(200);
    expect(Object.fromEntries(body.data.items.map((i: { variantId: string; quantity: number }) => [i.variantId, i.quantity]))).toEqual({ [a.variant.id]: 3, [b.variant.id]: 1 });
    expect((await user.get('/wishlist')).body.data).toHaveLength(1);
  });
});
