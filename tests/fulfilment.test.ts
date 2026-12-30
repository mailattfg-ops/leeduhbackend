import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';
import { visualOrder } from '../src/modules/documents/pdf.ts';
import { queueReminders, sendDueEmails } from '../src/modules/notifications/worker.ts';
import { browser, makeProduct, placeOrder, setZone, signedIn, stock } from './helpers.ts';

beforeEach(async () => { await setZone(); });

/** No payment provider exists, so tests write the paid state directly; the API has no way to do this. */
const markPaidForTest = (id: string) => db.order.update({ where: { id }, data: { financialStatus: 'PAID' } });
const step = (staff: Awaited<ReturnType<typeof signedIn>>, id: string) => ({
  status: (status: string) => staff.post(`/admin/orders/${id}/status`, { status, reason: 'test' }),
  delivery: (body: object) => staff.post(`/admin/orders/${id}/fulfilment`, body),
});

it('keeps unpaid orders out of picking, shipping and tax invoices', async () => {
  const { variant } = await makeProduct();
  const order = await placeOrder(browser(), variant.id);
  const staff = await signedIn('Staff', 'ORDER_MANAGER');
  await step(staff, order.id).status('CONFIRMED').expect(200);
  expect((await step(staff, order.id).delivery({ status: 'PICKING' }).expect(409)).body.error.code).toBe('PAYMENT_REQUIRED');
  await staff.get(`/admin/orders/${order.id}/documents/invoice`).expect(409);
  const pdf = await staff.get(`/admin/orders/${order.id}/documents/summary`).expect(200);
  expect(pdf.headers['content-type']).toBe('application/pdf');
  expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
});

it('ships, delivers, reviews and restocks a paid order exactly once', async () => {
  const { product, variant } = await makeProduct();
  const customer = await signedIn('Mariam Al Hashimi');
  const review = { rating: 5, title: 'Lovely', body: 'It lasted the whole evening.' };
  await customer.put(`/products/${product.id}/reviews/mine`, review).expect(403);
  const order = await placeOrder(customer, variant.id);
  const staff = await signedIn('Staff', 'ADMIN');
  const go = step(staff, order.id);
  await go.status('CONFIRMED').expect(200);
  await markPaidForTest(order.id);
  await go.status('PROCESSING').expect(200);
  await go.status('COMPLETED').expect(409);
  await go.delivery({ status: 'PICKING' }).expect(200);
  await go.delivery({ status: 'PACKED' }).expect(200);
  await go.delivery({ status: 'SHIPPED' }).expect(400);
  await go.delivery({ status: 'SHIPPED', courier: 'Test Courier', trackingNumber: 'T1' }).expect(200);
  await go.delivery({ status: 'SHIPPED', courier: 'Test Courier' }).expect(409);
  expect(await stock(variant.id)).toEqual({ onHand: 9, reserved: 0, allocated: 0 });
  await go.status('CANCELLED').expect(409);
  await go.delivery({ status: 'DELIVERED' }).expect(200);
  await go.status('COMPLETED').expect(200);
  expect((await customer.get(`/orders/${order.reference}`)).body.data).toMatchObject({ shipment: { courier: 'Test Courier' }, allowedRequests: ['RETURN'] });
  await staff.put(`/admin/orders/${order.id}/shipment`, { courier: 'Test Courier', trackingNumber: 'T2', estimatedDelivery: '2030-01-02' }).expect(200);
  expect((await customer.get(`/orders/${order.reference}`)).body.data.shipment).toMatchObject({ trackingNumber: 'T2' });

  await customer.put(`/products/${product.id}/reviews/mine`, review).expect(202);
  const reviews = async () => (await browser().get(`/products/${product.id}/reviews`)).body.data;
  expect((await reviews()).count).toBe(0);
  const { id } = await db.review.findFirstOrThrow({ where: { productId: product.id } });
  await staff.patch(`/admin/reviews/${id}`, { status: 'APPROVED' }).expect(200);
  expect(await reviews()).toMatchObject({ average: 5, items: [{ author: 'Mariam H.' }] });

  await go.delivery({ status: 'RETURNED', restock: true }).expect(200);
  await go.delivery({ status: 'RETURNED', restock: true }).expect(409);
  expect((await stock(variant.id)).onHand).toBe(10);
});

it('issues one numbered tax invoice for a paid order of a registered merchant', async () => {
  const { variant } = await makeProduct();
  const staff = await signedIn('Staff', 'ADMIN');
  await staff.put('/admin/settings/tax', { status: 'REGISTERED', rateBps: 500, pricesIncludeVat: true, trn: '', legalName: '' }).expect(400);
  await staff.put('/admin/settings/tax', { status: 'REGISTERED', rateBps: 500, pricesIncludeVat: true, trn: '100000000000003', legalName: 'Test Trading LLC' }).expect(200);
  const order = await placeOrder(browser(), variant.id);
  await db.storeSetting.delete({ where: { key: 'tax' } });
  await markPaidForTest(order.id);
  expect((await staff.get(`/admin/orders/${order.id}/documents/invoice`).expect(409)).body.error.code).toBe('VAT_NOT_CONFIGURED');
  await staff.put('/admin/settings/tax', { status: 'REGISTERED', rateBps: 500, pricesIncludeVat: true, trn: '100000000000003', legalName: 'Test Trading LLC' }).expect(200);
  await Promise.all([1, 2].map(() => staff.get(`/admin/orders/${order.id}/documents/invoice`).expect(200)));
  expect(await db.invoice.count({ where: { orderId: order.id } })).toBe(1);
  await db.storeSetting.delete({ where: { key: 'tax' } });
});

it('keeps the VAT treatment and discount of each line, and prints documents in the language of the order', async () => {
  const [taxed, zero] = [await makeProduct({ priceFils: 10_500 }), await makeProduct({ priceFils: 20_000 })];
  const staff = await signedIn('Staff', 'ADMIN');
  await staff.patch(`/admin/products/${zero.product.id}`, { taxCategory: 'ZERO_RATED' }).expect(200);
  await staff.put('/admin/settings/tax', { status: 'REGISTERED', rateBps: 500, pricesIncludeVat: true, deliveryTaxed: false, trn: '100000000000003', legalName: 'Test Trading LLC', legalNameAr: 'شركة الاختبار' }).expect(200);
  await db.offer.create({ data: { nameEn: 'Ten', percentOff: 10, scope: 'PRODUCT', targetId: zero.product.id } });
  const guest = browser();
  await guest.post('/cart/items', { variantId: zero.variant.id }).expect(200);
  const order = await placeOrder(guest, taxed.variant.id);
  expect(order).toMatchObject({ vatFils: 500, discountFils: 2_000, totalFils: 31_000 });
  const items = await db.orderItem.findMany({ where: { orderId: order.id }, orderBy: { unitPriceFils: 'asc' } });
  expect(items.map((i) => [i.taxCategory, i.discountFils])).toEqual([['STANDARD', 0], ['ZERO_RATED', 2_000]]);
  await markPaidForTest(order.id);
  const name = async (path: string) => (await staff.get(`/admin/orders/${order.id}/documents/${path}`).expect(200)).headers['content-disposition'];
  expect(await name('invoice')).toContain('-en.pdf');
  expect(await name('invoice?lang=ar')).toContain('-ar.pdf');
  await db.order.update({ where: { id: order.id }, data: { locale: 'ar' } });
  expect(await name('packing-slip')).toContain('-ar.pdf');
  expect(await db.invoice.findUniqueOrThrow({ where: { orderId: order.id } })).toMatchObject({ legalNameAr: 'شركة الاختبار' });
  await db.offer.deleteMany();
  await db.storeSetting.delete({ where: { key: 'tax' } });
});

it('cancels on approval, frees the stock and refuses strangers', async () => {
  const { variant } = await makeProduct();
  const guest = browser();
  const order = await placeOrder(guest, variant.id);
  const ask = (b: ReturnType<typeof browser>, type = 'CANCELLATION') => b.post(`/orders/${order.reference}/requests`, { type, reason: 'Changed my mind' });
  await ask(browser()).expect(404);
  await ask(guest, 'RETURN').expect(409);
  await ask(guest).expect(201);
  await ask(guest).expect(409);
  const staff = await signedIn('Staff', 'ORDER_MANAGER');
  const { id } = await db.customerRequest.findFirstOrThrow({ where: { orderId: order.id } });
  await staff.post(`/admin/requests/${id}/resolve`, { status: 'APPROVED' }).expect(200);
  await staff.post(`/admin/requests/${id}/resolve`, { status: 'APPROVED' }).expect(409);
  expect(await stock(variant.id)).toEqual({ onHand: 10, reserved: 0, allocated: 0 });
  await guest.post(`/orders/${order.reference}/reorder`).expect(200);
  expect((await guest.get('/cart')).body.data.items).toHaveLength(1);
});

it('sends each email once, retries failures and drops stale news', async () => {
  await db.notificationJob.deleteMany();
  const { variant } = await makeProduct();
  const order = await placeOrder(browser(), variant.id, 'Noor <script>');
  const sent: { to: string; html: string }[] = [];
  const send = (to: string, email: { html: string }) => { sent.push({ to, html: email.html }); return Promise.resolve(); };
  await sendDueEmails(() => Promise.reject(new Error('down')));
  expect(await db.notificationJob.findFirstOrThrow()).toMatchObject({ status: 'PENDING', attempts: 1 });
  await db.notificationJob.updateMany({ data: { nextRunAt: new Date(0) } });
  await Promise.all([sendDueEmails(send), sendDueEmails(send)]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: order.customerEmail });
  expect(sent[0]?.html).toContain('Noor &lt;script&gt;');
  await db.notificationJob.updateMany({ data: { status: 'PENDING', nextRunAt: new Date(0), createdAt: new Date(0) } });
  expect(await sendDueEmails(send)).toBe(0);
  expect(await db.notificationJob.findFirstOrThrow()).toMatchObject({ status: 'FAILED' });
});

it('reminds about an old bag once, and only with consent', async () => {
  await db.notificationJob.deleteMany();
  const { variant } = await makeProduct();
  await db.storeSetting.create({ data: { key: 'marketing', value: { bagReminders: true } } });
  const [yes, no] = [await signedIn('Opted In'), await signedIn('Opted Out')];
  await yes.patch('/account', { marketingOptIn: true }).expect(200);
  for (const c of [yes, no]) await c.post('/cart/items', { variantId: variant.id }).expect(200);
  expect(await queueReminders()).toBe(0);
  const later = new Date(Date.now() + 2 * 24 * 3_600_000);
  expect([await queueReminders(later), await queueReminders(later)]).toEqual([1, 0]);
  expect((await db.notificationJob.findFirstOrThrow()).recipient).toBe(yes.email);
  await yes.put(`/account/reminders/${variant.id}`, { days: 30 }).expect(200);
  expect(await queueReminders(new Date(Date.now() + 31 * 24 * 3_600_000))).toBe(1);
});

it('puts Arabic words in reading order for left-to-right PDF text', () => {
  expect(visualOrder('Name عود ورد 50 ml')).toBe('Name  عود\u00A0ورد  50 ml');
  expect(visualOrder('شقة 1204')).toBe('1204  شقة');
  expect(visualOrder('LD-1 عود', true)).toBe('عود  LD-1');
});
