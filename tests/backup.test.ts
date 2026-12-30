import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { beforeEach, expect, inject, it } from 'vitest';
import { open, readBackup, seal, writeBackup } from '../scripts/backup-file.ts';
import { pgUrl } from '../scripts/pg.ts';
import { db } from '../src/config/database.ts';
import { browser, makeProduct, placeOrder, setZone, signedIn, type Browser } from './helpers.ts';

beforeEach(async () => { await setZone(); });
const PASS = 'a long test passphrase';

async function connect(database: string) {
  const client = new Client(pgUrl(inject('pgPort'), database));
  await client.connect();
  return client;
}

it('restores a full backup into an empty database, row for row, and never into a used one', async () => {
  const { variant } = await makeProduct();
  const customer = await signedIn('ليلى Hassan');
  const order = await placeOrder(customer, variant.id);
  const source = await connect(new URL(process.env['DATABASE_URL'] ?? '').pathname.slice(1));
  const file = seal(await readBackup(source), PASS);
  expect(file.includes(order.customerEmail)).toBe(false);
  expect(() => open(file, 'another passphrase!')).toThrow(/Wrong passphrase/);
  const damaged = Buffer.from(file);
  damaged[60] = (damaged[60] ?? 0) ^ 1;
  expect(() => open(damaged, PASS)).toThrow(/damaged/);

  const name = `test_${randomUUID().replaceAll('-', '')}`;
  await source.query('SELECT pg_advisory_lock(1)');
  await source.query(`CREATE DATABASE "${name}" TEMPLATE test_template`);
  await source.query('SELECT pg_advisory_unlock(1)');
  const target = await connect(name);
  const backup = open(file, PASS);
  const summary = await writeBackup(target, backup);
  expect(summary).toMatchObject({ Order: backup.tables.find((t) => t.name === 'Order')?.rows.length, UserProfile: 1 });
  expect((await target.query('SELECT "reference", "totalFils" FROM "Order"')).rows).toEqual([{ reference: order.reference, totalFils: order.totalFils }]);
  // The next order must not reuse a number.
  const next = async (c: Client) => (await c.query<{ n: string }>("SELECT nextval('order_reference_seq') AS n")).rows[0]?.n;
  expect(await next(target)).toBe(await next(source));
  await expect(writeBackup(target, backup)).rejects.toThrow(/not empty/);
  await expect(writeBackup(source, backup)).rejects.toThrow(/not empty/);
  await Promise.all([source.end(), target.end()]);
});

const upload = (b: Browser, content: unknown, query = '') =>
  b.raw.post(`/api/v1/admin/backup/catalogue${query}`).set({ Origin: 'http://localhost:5173', 'Content-Type': 'application/octet-stream' }).send(typeof content === 'string' ? content : JSON.stringify(content));

it('compares a catalogue copy first, then restores it without touching stock or newer products', async () => {
  const { product, variant } = await makeProduct();
  const media = await db.media.create({ data: { key: `images/${randomUUID()}.webp`, url: '/images/a.webp', mime: 'image/webp', width: 1, height: 1, bytes: 1 } });
  await db.productVariant.update({ where: { id: variant.id }, data: { imageId: media.id } });
  await db.bundle.create({ data: { slug: randomUUID(), nameEn: 'Set', discountFils: 100, items: { create: { variantId: variant.id } } } });
  const owner = await signedIn('Owner', 'OWNER');
  await owner.put('/admin/settings/store', { nameEn: 'Shop' }).expect(200);
  const copy = (await owner.get('/admin/backup/catalogue').expect(200)).body as { products: { id: string; slug: string }[] };
  type Line = { section: string; added: number; changed: number; same: number };
  const lines = async (query = '') => ((await upload(owner, copy, query).expect(200)).body.data.report as Line[]).filter((l) => l.added || l.changed);
  expect(await lines()).toEqual([]);

  await db.productVariant.update({ where: { id: variant.id }, data: { priceFils: 1_000 } });
  await db.inventory.update({ where: { variantId: variant.id }, data: { onHand: 3 } });
  const newer = await makeProduct();
  const priceChange = [{ section: 'Sizes and prices', added: 0, changed: 1, same: expect.any(Number) }];
  expect(await lines()).toEqual(priceChange);
  expect((await db.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).priceFils).toBe(1_000);
  expect(await lines('?confirm=RESTORE')).toEqual(priceChange);
  expect(await db.productVariant.findUniqueOrThrow({ where: { id: variant.id }, include: { inventory: true } })).toMatchObject({ priceFils: 28_000, costFils: 5_000, inventory: { onHand: 3 } });
  expect(await db.product.count({ where: { id: newer.product.id } })).toBe(1);
  expect(await db.auditLog.count({ where: { action: 'BACKUP_RESTORE' } })).toBe(1);

  // A lost product comes back with its sizes and stock.
  await db.bundle.deleteMany();
  await db.productVariant.delete({ where: { id: variant.id } });
  await db.product.delete({ where: { id: product.id } });
  await lines('?confirm=RESTORE');
  expect(await db.product.findUniqueOrThrow({ where: { id: product.id }, include: { variants: { include: { inventory: true } } } })).toMatchObject({ variants: [{ id: variant.id, inventory: { onHand: 10 } }] });
  expect(await db.bundle.count()).toBe(1);

  await upload(owner, 'not json').expect(400);
  await upload(owner, { ...copy, products: copy.products.map((p) => ({ ...p, slug: '../x' })) }, '?confirm=RESTORE').expect(400);
  await upload(await signedIn('Products', 'PRODUCT_MANAGER'), copy).expect(403);
  await upload(browser(), copy).expect(401);
});
