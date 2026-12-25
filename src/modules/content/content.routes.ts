import { Router } from 'express';
import { notFound } from '../../common/errors.ts';
import { ok } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { activeOffers, running } from '../promotions/promotions.service.ts';
import { getSetting } from '../settings/settings.service.ts';
import { sharePage, shareQuery } from './share.ts';
import { productInclude, toPublicProduct } from '../catalog/catalog.service.ts';

export const contentRoutes = Router();

contentRoutes.get('/pages', async (_req, res) => ok(res, await db.contentPage.findMany({ where: { published: true }, select: { slug: true, titleEn: true, titleAr: true }, orderBy: { slug: 'asc' } })));
contentRoutes.get('/pages/:slug', async (req, res) => {
  const page = await db.contentPage.findFirst({ where: { slug: req.params.slug, published: true }, omit: { published: true } });
  if (!page) throw notFound('Page');
  ok(res, page);
});

contentRoutes.get('/bundles', async (_req, res) => {
  const [bundles, offers] = await Promise.all([
    db.bundle.findMany({ where: { ...running(), items: { every: { variant: { active: true, product: { status: 'PUBLISHED' } } } } }, include: { items: { include: { variant: { include: { product: { include: productInclude } } } } }, image: true }, orderBy: { sortOrder: 'asc' } }),
    activeOffers(),
  ]);
  ok(res, bundles.filter((b) => b.items.length).map((b) => {
    const valueFils = b.items.reduce((sum, i) => sum + i.variant.priceFils * i.quantity, 0);
    return {
      id: b.id, slug: b.slug, nameEn: b.nameEn, nameAr: b.nameAr, descriptionEn: b.descriptionEn, descriptionAr: b.descriptionAr,
      imageUrl: b.image?.url ?? null, valueFils, priceFils: valueFils - Math.min(b.discountFils, valueFils),
      items: b.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity, product: toPublicProduct(i.variant.product, offers) })),
    };
  }));
});

/** Arabic pages have the same address with ?lang=ar. */
const alternates = (path: string) =>
  [['en', path], ['ar', `${path}?lang=ar`], ['x-default', path]].map(([lang, p]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${env.FRONTEND_URL}${p}"/>`).join('');

/** Served at the storefront's own address through the host's rewrite rules. */
contentRoutes.get('/sitemap.xml', async (_req, res) => {
  const [products, pages] = await Promise.all([
    db.product.findMany({ where: { status: 'PUBLISHED' }, select: { slug: true, updatedAt: true } }),
    db.contentPage.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }),
  ]);
  const urls = [
    ...['/', '/shop', '/purifiers', '/sets', '/story', '/contact', '/locations', '/scent-finder'].map((path) => ({ path, at: undefined })),
    ...products.map((p) => ({ path: `/products/${p.slug}`, at: p.updatedAt })), ...pages.map((p) => ({ path: `/pages/${p.slug}`, at: p.updatedAt })),
  ];
  const body = urls.map(({ path, at }) => `<url><loc>${env.FRONTEND_URL}${path}</loc>${at ? `<lastmod>${at.toISOString()}</lastmod>` : ''}${alternates(path)}</url>`).join('');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${body}</urlset>`);
});
contentRoutes.get('/robots.txt', async (_req, res) => {
  const { allowIndexing } = await getSetting('seo');
  const rules = allowIndexing ? `Disallow: /admin\nDisallow: /account\nDisallow: /checkout\nDisallow: /orders/\nDisallow: /api/\nSitemap: ${env.FRONTEND_URL}/sitemap.xml\n` : 'Disallow: /\n';
  res.type('text/plain').send(`User-agent: *\n${rules}`);
});

/**
 * Plain HTML for link previews and crawlers that do not run JavaScript. The host sends them here by
 * user agent. It is built from the database at every request, so prices and stock are never out of date.
 */
contentRoutes.get('/share', async (req, res) => {
  const { path, lang } = shareQuery.parse(req.query);
  const html = await sharePage(path, lang);
  res.status(html ? 200 : 404).set('Cache-Control', 'public, max-age=300').type('html').send(html ?? 'Not found');
});
