import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { db } from '../src/config/database.ts';

async function variant(onHand: number) {
  const category = await db.category.create({ data: { slug: randomUUID(), nameEn: 'Test' } });
  return db.productVariant.create({
    data: {
      sku: randomUUID(),
      labelEn: '50 ml',
      priceFils: 100,
      inventory: { create: { onHand } },
      product: { create: { slug: randomUUID(), nameEn: 'Test', format: 'test', categoryId: category.id } },
    },
  });
}

describe('database integrity', () => {
  it('refuses to reserve more stock than exists', async () => {
    const { id } = await variant(1);
    await expect(db.inventory.update({ where: { variantId: id }, data: { reserved: 2 } })).rejects.toThrow(/no_oversell/);
    await expect(db.inventory.update({ where: { variantId: id }, data: { onHand: -1 } })).rejects.toThrow(/no_oversell/);
  });

  it('refuses a compare-at price that is not a real reduction', async () => {
    const { id } = await variant(1);
    await expect(db.productVariant.update({ where: { id }, data: { compareAtFils: 100 } })).rejects.toThrow(/prices/);
  });

  it('enables row level security on every business table', async () => {
    const open = await db.$queryRaw<unknown[]>`
      SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND relkind = 'r' AND NOT relrowsecurity AND relname <> '_prisma_migrations'`;
    expect(open).toEqual([]);
  });
});
