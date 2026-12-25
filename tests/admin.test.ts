import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/common/csv.ts';
import { db } from '../src/config/database.ts';
import { browser, makeProduct, placeOrder, setZone, signedIn } from './helpers.ts';

const group = () => ({ slug: `g-${randomUUID()}`, nameEn: 'Group', nameAr: null, sortOrder: 0, active: true });

describe('catalogue management', () => {
  it('creates a draft, adds a photo and publishes it', async () => {
    const staff = await signedIn('Products', 'PRODUCT_MANAGER');
    const category = (await staff.post('/admin/categories', group()).expect(201)).body.data;
    const collection = (await staff.post('/admin/collections', group()).expect(201)).body.data;
    const slug = `new-${randomUUID()}`;
    const product = (await staff.post('/admin/products', { nameEn: 'New', slug, format: 'parfum', categoryId: category.id, variant: { sku: slug.toUpperCase(), labelEn: '50 ml', priceFils: 9_900 } }).expect(201)).body.data;
    await browser().get(`/products/${slug}`).expect(404);

    const png = await sharp({ create: { width: 3000, height: 100, channels: 3, background: '#a87' } }).withExif({ IFD0: { Artist: 'secret' } }).png().toBuffer();
    const upload = (body: Buffer | string) => staff.raw.post('/api/v1/admin/media?altEn=Bottle').set({ Origin: 'http://localhost:5173', 'Content-Type': 'image/png' }).send(body);
    await upload(Buffer.from('<svg onload="alert(1)"/>')).expect(400);
    const media = (await upload(png).expect(201)).body.data;
    expect(media).toMatchObject({ mime: 'image/webp', width: 2000, altEn: 'Bottle' });
    const file = (await staff.raw.get(media.url).expect(200)).body as Buffer;
    expect((await sharp(file).metadata()).exif).toBeUndefined();

    await staff.put(`/admin/products/${product.id}/placement`, { collectionIds: [collection.id], mediaIds: [media.id] }).expect(200);
    await staff.patch(`/admin/products/${product.id}`, { status: 'PUBLISHED' }).expect(200);
    expect((await browser().get(`/products/${slug}`)).body.data).toMatchObject({ collections: [collection.slug], images: [{ url: media.url }] });
    expect((await staff.delete(`/admin/media/${media.id}`).expect(409)).body.error.code).toBe('IN_USE');
    await staff.delete(`/admin/categories/${category.id}`).expect(409);
    await staff.put(`/admin/products/${product.id}/placement`, { mediaIds: [] }).expect(200);
    await staff.delete(`/admin/media/${media.id}`).expect(200);
    await staff.raw.get(media.url).expect(404);
  });
});

describe('access', () => {
  it('gives each role only its own sections', async () => {
    const marketing = await signedIn('M', 'MARKETING_MANAGER');
    const support = await signedIn('S', 'CUSTOMER_SUPPORT');
    const customer = await signedIn('C');
    for (const path of ['/admin/customers', '/admin/orders', '/admin/audit-logs', '/admin/staff', '/admin/subscribers/export']) await marketing.get(path).expect(403);
    await support.get('/admin/customers').expect(200);
    await support.get('/admin/customers/export').expect(403);
    await support.post(`/admin/customers/${customer.id}/access`, { disabled: true }).expect(403);
    for (const path of ['/admin/dashboard', '/admin/media', '/admin/coupons', '/admin/backup/catalogue']) await customer.get(path).expect(403);
    expect((await support.get('/admin/dashboard')).body.data).toMatchObject({ lowStock: null, pendingReviews: null });
  });

  it('lets only owners change roles and always keeps one owner', async () => {
    const owner = await signedIn('Owner', 'OWNER');
    const admin = await signedIn('Admin', 'ADMIN');
    const person = await signedIn('Person');
    await admin.put('/admin/staff', { email: person.email, roles: ['OWNER'] }).expect(403);
    await owner.put('/admin/staff', { email: person.email, roles: ['ORDER_MANAGER'] }).expect(200);
    expect((await person.get('/auth/me')).body.data).toBeNull();
    await db.userRole.deleteMany({ where: { role: 'OWNER', userId: { not: owner.id } } });
    expect((await owner.put('/admin/staff', { email: owner.email, roles: [] }).expect(409)).body.error.code).toBe('LAST_OWNER');
    await owner.get('/admin/staff').expect(200);
    expect((await owner.get('/admin/audit-logs?entity=UserProfile')).body.data[0]).toMatchObject({ action: 'STAFF_ROLES', actorName: 'Owner' });
  });

  it('closes a customer account at once', async () => {
    const admin = await signedIn('Admin', 'ADMIN');
    const customer = await signedIn('Customer');
    await admin.post(`/admin/customers/${customer.id}/access`, { disabled: true }).expect(200);
    expect((await customer.get('/auth/me')).body.data).toBeNull();
    const other = await signedIn('Leaving');
    await other.post('/account/deactivate', { confirmEmail: 'wrong@example.test' }).expect(400);
    await other.post('/account/deactivate', { confirmEmail: other.email }).expect(200);
    await other.post('/auth/login', { email: other.email, password: 'correct-horse-battery' }).expect(401);
    await admin.post('/account/deactivate', { confirmEmail: admin.email }).expect(400);
  });
});

describe('content and reports', () => {
  it('shows pages only once published', async () => {
    const staff = await signedIn('M', 'MARKETING_MANAGER');
    const page = { titleEn: 'Privacy', titleAr: null, bodyEn: 'Text', bodyAr: null, published: false };
    await staff.put('/admin/pages/privacy', page).expect(200);
    await browser().get('/pages/privacy').expect(404);
    await staff.put('/admin/pages/privacy', { ...page, published: true }).expect(200);
    await browser().get('/pages/privacy').expect(200);
    const sitemap = await browser().get('/sitemap.xml').expect(200);
    expect(sitemap.text).toContain('<loc>http://localhost:5173/pages/privacy</loc>');
  });

  it('separates requested value from paid sales', async () => {
    await setZone();
    const { variant } = await makeProduct();
    const order = await placeOrder(browser(), variant.id);
    const staff = await signedIn('R', 'REPORT_VIEWER');
    const day = new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10);
    const { days, products, emirates } = (await staff.get(`/admin/reports/sales?from=${day}&to=${day}`).expect(200)).body.data;
    expect(days).toEqual([{ day, orders: 1, requestedFils: order.totalFils, paidOrders: 0, paidFils: 0 }]);
    expect([products[0].quantity, emirates]).toEqual([1, [{ emirate: 'DUBAI', orders: 1 }]]);
    expect((await staff.get(`/admin/reports/sales?from=${day}&to=${day}&format=csv`)).text).toContain(`${day},1,305,0,0`);
    await staff.get('/admin/reports/sales?from=2026-02-01&to=2026-01-01').expect(400);
  });

  it('neutralises spreadsheet formulas in exports', () => {
    expect(toCsv(['A'], [['=HYPERLINK("x")'], ['a,b'], [-5]])).toBe('\uFEFFA\r\n"\'=HYPERLINK(""x"")"\r\n"a,b"\r\n-5\r\n');
  });
});
