import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '../../common/errors.ts';
import { ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import type { Prisma } from '../../generated/prisma/client.ts';
import { getPublicSettings } from '../settings/settings.service.ts';
import { activeOffers } from '../promotions/promotions.service.ts';
import { productInclude, toPublicProduct } from './catalog.service.ts';

export const catalogRoutes = Router();

const slug = z.string().max(120).regex(/^[a-z0-9-]+$/);
const listQuery = pageQuery.extend({
  limit: z.coerce.number().int().min(1).max(100).default(48),
  search: z.string().trim().max(100).optional(),
  category: slug.optional(),
  collection: slug.optional(),
  featured: z.enum(['true']).optional(),
  sort: z.enum(['featured', 'name']).default('featured'),
});

catalogRoutes.get('/products', async (req, res) => {
  const q = listQuery.parse(req.query);
  const searchable = ['nameEn', 'nameAr', 'subtitleEn', 'familyEn', 'topNotesEn', 'heartNotesEn', 'baseNotesEn'] as const;
  const where: Prisma.ProductWhereInput = {
    status: 'PUBLISHED',
    variants: { some: { active: true } },
    ...(q.category && { category: { slug: q.category, active: true } }),
    ...(q.collection && { collections: { some: { collection: { slug: q.collection, active: true } } } }),
    ...(q.featured && { featured: true }),
    ...(q.search && { OR: searchable.map((f) => ({ [f]: { contains: q.search, mode: 'insensitive' as const } })) }),
  };
  const offers = await activeOffers();
  const [products, total] = await Promise.all([
    db.product.findMany({ where, include: productInclude, orderBy: q.sort === 'name' ? [{ nameEn: 'asc' }] : [{ sortOrder: 'asc' }, { nameEn: 'asc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
    db.product.count({ where }),
  ]);
  paginated(res, products.map((p) => toPublicProduct(p, offers)), total, q);
});

catalogRoutes.get('/products/:slug', async (req, res) => {
  const product = await db.product.findFirst({ where: { slug: slug.parse(req.params.slug), status: 'PUBLISHED' }, include: productInclude });
  if (!product) throw notFound('Product');
  ok(res, toPublicProduct(product, await activeOffers()));
});

const visible = { where: { active: true }, orderBy: { sortOrder: 'asc' }, omit: { active: true } } as const;
catalogRoutes.get('/categories', async (_req, res) => ok(res, await db.category.findMany(visible)));
catalogRoutes.get('/collections', async (_req, res) => ok(res, await db.collection.findMany(visible)));
catalogRoutes.get('/settings', async (_req, res) => ok(res, await getPublicSettings()));
