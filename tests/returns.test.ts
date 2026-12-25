import sharp from 'sharp';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import { sendDueEmails } from '../src/modules/notifications/worker.ts';
import { browser, makeProduct, placeOrder, setZone, signedIn, stock } from './helpers.ts';

beforeEach(async () => { await setZone(); });

/** Tests write the paid and delivered state directly; the API cannot mark an order as paid. */
async function deliveredOrder(quantity = 3) {
  const { variant } = await makeProduct({ priceFils: 10_000 });
  const customer = await signedIn('Return Customer');
  await customer.post('/cart/items', { variantId: variant.id, quantity }).expect(200);
  const order = await placeOrder(customer, null);
  const staff = await signedIn('Staff', 'ORDER_MANAGER');
  await staff.post(`/admin/orders/${order.id}/status`, { status: 'CONFIRMED', reason: 'test' }).expect(200);
  await db.order.update({ where: { id: order.id }, data: { financialStatus: 'PAID' } });
  await staff.post(`/admin/orders/${order.id}/status`, { status: 'PROCESSING', reason: 'test' }).expect(200);
  for (const status of ['PICKING', 'PACKED', 'SHIPPED', 'DELIVERED']) await staff.post(`/admin/orders/${order.id}/fulfilment`, { status, courier: status === 'SHIPPED' ? 'Courier' : undefined }).expect(200);
  const item = await db.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
  return { customer, staff, order, variant, item, url: `/orders/${order.reference}/requests` };
}
const requestOf = (orderId: string, type: 'RETURN' | 'REFUND') => db.customerRequest.findFirstOrThrow({ where: { orderId, type }, orderBy: { createdAt: 'desc' } });
const image = (b: Awaited<ReturnType<typeof signedIn>>, path: string, body: Buffer) => b.raw.post(`/api/v1${path}`).set({ Origin: 'http://localhost:5173', 'Content-Type': 'image/png' }).send(body);
const png = () => sharp({ create: { width: 40, height: 40, channels: 3, background: '#a67c52' } }).png().toBuffer();

it('returns part of an order, restocks only good units and then allows a refund', async () => {
  const { customer, staff, order, variant, item, url } = await deliveredOrder();
  const ask = (quantity: number, type = 'RETURN') => customer.post(url, { type, reason: 'Not for me', items: [{ orderItemId: item.id, quantity }] });
  await customer.post(url, { type: 'RETURN', reason: 'Not for me' }).expect(400);
  await ask(4).expect(400);
  await ask(1, 'REFUND').expect(409);
  await ask(2).expect(201);
  const { id } = await requestOf(order.id, 'RETURN');
  const resolve = (body: object, to = id) => staff.post(`/admin/requests/${to}/resolve`, body);
  await customer.put(`${url}/${id}/tracking`, { returnTracking: 'R-123' }).expect(409);
  await resolve({ status: 'RECEIVED' }).expect(409);
  await resolve({ status: 'APPROVED' }).expect(200);
  await customer.put(`${url}/${id}/tracking`, { returnTracking: 'R-123' }).expect(200);
  await resolve({ status: 'RECEIVED' }).expect(200);
  const before = (await stock(variant.id)).onHand;
  await resolve({ status: 'INSPECTED', restock: [{ orderItemId: item.id, quantity: 3 }] }).expect(400);
  await resolve({ status: 'INSPECTED', restock: [{ orderItemId: item.id, quantity: 1 }] }).expect(200);
  await resolve({ status: 'INSPECTED', restock: [{ orderItemId: item.id, quantity: 1 }] }).expect(409);
  expect((await stock(variant.id)).onHand).toBe(before + 1);
  await resolve({ status: 'COMPLETED' }).expect(200);
  await ask(2).expect(400);
  await ask(1).expect(201);

  await ask(2, 'REFUND').expect(201);
  const refund = await requestOf(order.id, 'REFUND');
  expect(refund.requestedFils).toBe(20_000);
  await resolve({ status: 'APPROVED', eligibleFils: 9_999_999 }, refund.id).expect(400);
  await resolve({ status: 'APPROVED', eligibleFils: 15_000 }, refund.id).expect(200);
  // Approving a refund moves no money.
  expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).financialStatus).toBe('PAID');
  expect((await staff.get(`/admin/requests/${refund.id}/credit-note`).expect(409)).body.error.code).toBe('INVOICE_REQUIRED');
  await db.invoice.create({ data: { orderId: order.id, number: 'TEST-1', legalName: 'Test LLC', trn: '1'.repeat(15), addressEn: 'Dubai' } });
  expect((await staff.get(`/admin/requests/${refund.id}/credit-note`).expect(200)).headers['content-type']).toBe('application/pdf');

  const sent: string[] = [];
  await db.notificationJob.updateMany({ where: { type: { not: 'REQUEST_UPDATED' } }, data: { status: 'SENT' } });
  await sendDueEmails((_to, email) => { sent.push(email.html); return Promise.resolve(); });
  expect(sent).toHaveLength(4);
  expect(sent.some((html) => html.includes('The money has not been sent yet'))).toBe(true);
});

it('refuses returns when they are switched off or the time has passed', async () => {
  const { customer, order, item, url } = await deliveredOrder(1);
  const ask = () => customer.post(url, { type: 'RETURN', reason: 'Too late', items: [{ orderItemId: item.id, quantity: 1 }] });
  const policy = (value: object) => db.storeSetting.upsert({ where: { key: 'returns' }, create: { key: 'returns', value }, update: { value } });
  await policy({ enabled: false });
  await ask().expect(409);
  await policy({ enabled: true, windowDays: 7 });
  await db.orderStatusHistory.updateMany({ where: { orderId: order.id, toValue: 'DELIVERED' }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
  await ask().expect(409);
  await policy({ enabled: true, windowDays: 30 });
  await ask().expect(201);
  await db.storeSetting.delete({ where: { key: 'returns' } });
});

it('keeps customer photos private until a review is approved', async () => {
  const { customer, staff, order, variant, item, url } = await deliveredOrder(1);
  await customer.post(url, { type: 'RETURN', reason: 'Broken cap', items: [{ orderItemId: item.id, quantity: 1 }] }).expect(201);
  const { id } = await requestOf(order.id, 'RETURN');
  await image(customer, `${url}/${id}/photos`, Buffer.from('not an image')).expect(400);
  const [stranger, marketing] = [await signedIn('Stranger'), await signedIn('Marketing', 'MARKETING_MANAGER')];
  await image(stranger, `${url}/${id}/photos`, await png()).expect(404);
  const added = await image(customer, `${url}/${id}/photos`, await png()).expect(201);
  const photo = (added.body.data.requests[0].photos[0] as string).replace('/api/v1', '');
  await customer.get(photo).expect(200);
  await staff.get(photo).expect(200);
  for (const b of [browser(), stranger, marketing]) await b.get(photo).expect(404);

  const reviews = `/products/${variant.productId}/reviews`;
  await image(customer, `${reviews}/mine/photos`, await png()).expect(404);
  await customer.put(`${reviews}/mine`, { rating: 5, title: 'Lovely', body: 'It lasted the whole evening.' }).expect(202);
  for (const status of [201, 201, 201, 409]) await image(customer, `${reviews}/mine/photos`, await png()).expect(status);
  const mine = ((await customer.get(`${reviews}/mine`)).body.data.photos[0] as string).replace('/api/v1', '');
  await browser().get(mine).expect(404);
  const review = await db.review.findFirstOrThrow({ where: { productId: variant.productId } });
  await marketing.patch(`/admin/reviews/${review.id}`, { status: 'APPROVED' }).expect(200);
  await browser().get(mine).expect(200);
  expect((await browser().get(reviews)).body.data).toMatchObject({ distribution: [{ rating: 5, count: 1 }, { rating: 4 }, { rating: 3 }, { rating: 2 }, { rating: 1 }], items: [{ photos: { length: 3 } }] });
});
