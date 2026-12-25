import { raw, Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.ts';
import { conflict, notFound } from '../../common/errors.ts';
import { idParam, ok, pageQuery, paginated } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { requirePermission } from '../auth/session.ts';
import { productInclude } from '../catalog/catalog.service.ts';
import { deleteImage, uploadImage } from '../media/media.service.ts';

export const catalogAdmin = Router();
const name = z.string().trim().min(1).max(160);
const nameAr = z.string().trim().max(160).nullable();
const slug = z.string().trim().max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens');
const sku = z.string().trim().regex(/^[A-Z0-9-]{3,60}$/, 'Use capital letters, numbers and hyphens');
const price = z.number().int().min(1).max(100_000_000);

export const productCreate = z.strictObject({ nameEn: name, nameAr: nameAr.default(null), slug, format: z.string().trim().min(1).max(60), categoryId: z.uuid(), variant: z.strictObject({ sku, labelEn: z.string().trim().min(1).max(60), priceFils: price }) });
catalogAdmin.post('/products', requirePermission('products:write'), async (req, res) => {
  const { variant, ...data } = productCreate.parse(req.body);
  const product = await db.$transaction(async (tx) => {
    const created = await tx.product.create({ data: { ...data, variants: { create: { ...variant, isDefault: true, inventory: { create: {} } } } }, include: productInclude });
    await audit(tx, req, 'PRODUCT_CREATE', 'Product', created.id, undefined, { ...data, variant });
    return created;
  });
  ok(res, product, 'Product created as a draft', 201);
});

export const variantCreate = z.strictObject({ sku, labelEn: z.string().trim().min(1).max(60), labelAr: z.string().trim().max(60).nullable().default(null), priceFils: price });
catalogAdmin.post('/products/:id/variants', requirePermission('products:write'), async (req, res) => {
  const productId = idParam(req);
  const data = variantCreate.parse(req.body);
  const variant = await db.$transaction(async (tx) => {
    const sortOrder = await tx.productVariant.count({ where: { productId } });
    const created = await tx.productVariant.create({ data: { ...data, productId, sortOrder, isDefault: sortOrder === 0, inventory: { create: {} } } });
    await audit(tx, req, 'VARIANT_CREATE', 'ProductVariant', created.id, undefined, data);
    return created;
  });
  ok(res, variant, 'Size added', 201);
});

export const productPlacement = z.strictObject({ categoryId: z.uuid(), collectionIds: z.array(z.uuid()).max(30), mediaIds: z.array(z.uuid()).max(12) }).partial();
/** Category, collections and photo order are saved as complete lists. */
catalogAdmin.put('/products/:id/placement', requirePermission('products:write'), async (req, res) => {
  const id = idParam(req);
  const body = productPlacement.parse(req.body);
  const product = await db.$transaction(async (tx) => {
    if (body.categoryId) await tx.product.update({ where: { id }, data: { categoryId: body.categoryId } });
    if (body.collectionIds) {
      await tx.productCollection.deleteMany({ where: { productId: id } });
      await tx.productCollection.createMany({ data: [...new Set(body.collectionIds)].map((collectionId) => ({ productId: id, collectionId })) });
    }
    if (body.mediaIds) {
      await tx.productImage.deleteMany({ where: { productId: id } });
      await tx.productImage.createMany({ data: [...new Set(body.mediaIds)].map((mediaId, sortOrder) => ({ productId: id, mediaId, sortOrder })) });
    }
    await audit(tx, req, 'PRODUCT_PLACEMENT', 'Product', id, undefined, body);
    return tx.product.findUniqueOrThrow({ where: { id }, include: productInclude });
  });
  ok(res, product, 'Product saved');
});

// Categories and collections ------------------------------------------------------------------
export const groupBody = z.strictObject({ slug, nameEn: name, nameAr, sortOrder: z.number().int().min(0).max(10_000), active: z.boolean() });
const withCount = { orderBy: [{ sortOrder: 'asc' as const }, { nameEn: 'asc' as const }], include: { _count: { select: { products: true } } } };

catalogAdmin.get('/categories', requirePermission('products:read'), async (_req, res) => ok(res, await db.category.findMany(withCount)));
catalogAdmin.post('/categories', requirePermission('products:write'), async (req, res) => {
  const data = groupBody.parse(req.body);
  ok(res, await db.$transaction(async (tx) => { const c = await tx.category.create({ data }); await audit(tx, req, 'CATEGORY_CREATE', 'Category', c.id, undefined, data); return c; }), 'Category saved', 201);
});
catalogAdmin.put('/categories/:id', requirePermission('products:write'), async (req, res) => {
  const [id, data] = [idParam(req), groupBody.parse(req.body)];
  ok(res, await db.$transaction(async (tx) => { await audit(tx, req, 'CATEGORY_UPDATE', 'Category', id, await tx.category.findUnique({ where: { id } }), data); return tx.category.update({ where: { id }, data }); }), 'Category saved');
});
catalogAdmin.delete('/categories/:id', requirePermission('products:write'), async (req, res) => {
  const id = idParam(req);
  if (await db.product.count({ where: { categoryId: id } })) throw conflict('IN_USE', 'Move its products to another category first');
  await db.$transaction(async (tx) => { await audit(tx, req, 'CATEGORY_DELETE', 'Category', id, await tx.category.delete({ where: { id } })); });
  ok(res, null, 'Category deleted');
});

catalogAdmin.get('/collections', requirePermission('products:read'), async (_req, res) => ok(res, await db.collection.findMany(withCount)));
catalogAdmin.post('/collections', requirePermission('products:write'), async (req, res) => {
  const data = groupBody.parse(req.body);
  ok(res, await db.$transaction(async (tx) => { const c = await tx.collection.create({ data }); await audit(tx, req, 'COLLECTION_CREATE', 'Collection', c.id, undefined, data); return c; }), 'Collection saved', 201);
});
catalogAdmin.put('/collections/:id', requirePermission('products:write'), async (req, res) => {
  const [id, data] = [idParam(req), groupBody.parse(req.body)];
  ok(res, await db.$transaction(async (tx) => { await audit(tx, req, 'COLLECTION_UPDATE', 'Collection', id, await tx.collection.findUnique({ where: { id } }), data); return tx.collection.update({ where: { id }, data }); }), 'Collection saved');
});
catalogAdmin.delete('/collections/:id', requirePermission('products:write'), async (req, res) => {
  const id = idParam(req);
  await db.$transaction(async (tx) => { await audit(tx, req, 'COLLECTION_DELETE', 'Collection', id, await tx.collection.delete({ where: { id } })); });
  ok(res, null, 'Collection deleted');
});

// Media ---------------------------------------------------------------------------------------
catalogAdmin.get('/media', requirePermission('products:read'), async (req, res) => {
  const q = pageQuery.parse(req.query);
  const [rows, total] = await Promise.all([db.media.findMany({ include: { _count: { select: { products: true, variants: true, bundles: true } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }), db.media.count()]);
  paginated(res, rows, total, q);
});
const altText = z.object({ altEn: z.string().trim().max(200).optional(), altAr: z.string().trim().max(200).optional() }).transform((a) => ({ altEn: a.altEn || null, altAr: a.altAr || null }));
/** The body is the image file itself; alt text goes in the query string. */
catalogAdmin.post('/media', requirePermission('products:write'), raw({ type: 'image/*', limit: '10mb' }), async (req, res) => {
  const alt = altText.parse(req.query);
  if (!Buffer.isBuffer(req.body)) throw notFound('Image');
  const media = await uploadImage(req.body, alt);
  await audit(db, req, 'MEDIA_UPLOAD', 'Media', media.id);
  ok(res, media, 'Image uploaded', 201);
});
catalogAdmin.patch('/media/:id', requirePermission('products:write'), async (req, res) => ok(res, await db.media.update({ where: { id: idParam(req) }, data: altText.parse(req.body) }), 'Image saved'));
catalogAdmin.delete('/media/:id', requirePermission('products:write'), async (req, res) => {
  const media = await deleteImage(idParam(req));
  await audit(db, req, 'MEDIA_DELETE', 'Media', media.id, { key: media.key });
  ok(res, null, 'Image deleted');
});
