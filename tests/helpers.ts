import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.ts';
import { db } from '../src/config/database.ts';
import type { StaffRole } from '../src/generated/prisma/enums.ts';

const app = createApp();
const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct-horse-battery';

/** One simulated browser with its own cookie jar. */
export function browser() {
  const agent = request.agent(app);
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (path: string, body?: object, headers: Record<string, string> = {}) =>
    agent[method](`/api/v1${path}`).set({ Origin: ORIGIN, ...headers }).send(body);
  return { get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), delete: call('delete'), raw: agent };
}
export type Browser = ReturnType<typeof browser>;

export async function signedIn(fullName = 'Test Customer', role?: StaffRole) {
  const b = browser();
  const email = `${randomUUID()}@example.test`;
  await b.post('/auth/register', { email, password: PASSWORD, fullName }).expect(202);
  const { id } = await db.userProfile.findUniqueOrThrow({ where: { email } });
  if (role) await db.userRole.create({ data: { userId: id, role } });
  await b.post('/auth/login', { email, password: PASSWORD }).expect(200);
  return { ...b, email, id };
}

export async function makeProduct({ onHand = 10, priceFils = 28_000 } = {}) {
  const category = await db.category.upsert({ where: { slug: 'test' }, create: { slug: 'test', nameEn: 'Test' }, update: {} });
  const slug = `p-${randomUUID()}`;
  const product = await db.product.create({
    data: {
      slug, nameEn: 'Test Perfume', format: 'parfum', status: 'PUBLISHED', categoryId: category.id,
      variants: { create: { sku: slug.toUpperCase(), labelEn: '50 ml', priceFils, costFils: 5_000, isDefault: true, inventory: { create: { onHand } } } },
    },
    include: { variants: true },
  });
  const variant = product.variants[0];
  if (!variant) throw new Error('variant missing');
  return { product, variant };
}

export const setZone = (data: { standardFils?: number; expressFils?: number | null; freeThresholdFils?: number | null; enabled?: boolean } = {}) => {
  const zone = { enabled: true, standardFils: 2_500, expressFils: null, freeThresholdFils: null, ...data };
  return db.shippingZone.upsert({ where: { emirate: 'DUBAI' }, create: { emirate: 'DUBAI', ...zone }, update: zone });
};

export const address = {
  recipientName: 'Recipient Person', phone: '+971501234567', emirate: 'DUBAI', city: 'Dubai', area: 'Al Barsha', street: 'Street 1', building: 'Tower 2',
};

export async function orderPayload(b: Browser, fullName = 'Guest Buyer') {
  const { body } = await b.get('/cart?emirate=DUBAI').expect(200);
  return {
    customer: { fullName, email: 'buyer@example.test', phone: '+971501234567' }, address, deliveryMethod: 'standard', quoteHash: body.data.quoteHash as string,
  };
}
export const submit = (b: Browser, payload: object, key: string = randomUUID()) => b.post('/orders', payload, { 'Idempotency-Key': key });

export async function placeOrder(b: Browser, variantId: string | null, fullName?: string) {
  if (variantId) await b.post('/cart/items', { variantId }).expect(200);
  const res = await submit(b, await orderPayload(b, fullName)).expect(201);
  return db.order.findUniqueOrThrow({ where: { reference: res.body.data.reference } });
}
export const stock = (variantId: string) => db.inventory.findUniqueOrThrow({ where: { variantId }, select: { onHand: true, reserved: true, allocated: true } });
