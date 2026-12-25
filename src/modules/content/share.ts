import { z } from 'zod';
import { escapeHtml } from '../../common/format.ts';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { productInclude, toPublicProduct } from '../catalog/catalog.service.ts';
import { activeOffers } from '../promotions/promotions.service.ts';
import { getSetting } from '../settings/settings.service.ts';

export const shareQuery = z.object({ path: z.string().max(200).regex(/^\/(products\/|pages\/)?[a-z0-9-]*$/), lang: z.enum(['en', 'ar']).default('en') });

const absolute = (url: string) => new URL(url, env.FRONTEND_URL).href;
/** JSON inside a script tag must not be able to close it. */
const jsonLd = (data: object) => `<script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>`;

export async function sharePage(path: string, lang: 'en' | 'ar') {
  const pick = (en: string | null | undefined, ar: string | null | undefined) => (lang === 'ar' && ar ? ar : (en ?? ''));
  const [store, seo] = [await getSetting('store'), await getSetting('seo')];
  const brand = pick(store.nameEn, store.nameAr) || 'LEEDUH';
  let title = pick(seo.titleEn, seo.titleAr) || 'LEEDUH · Fine Perfumes & Purifiers | Dubai';
  let description = pick(seo.descriptionEn, seo.descriptionAr) || 'LEEDUH Perfumes Dubai: small-batch extrait perfumes and dedicated home and car purifiers.';
  let image = seo.imageUrl;
  let [body, data] = ['', ''];
  const [, kind, slug = ''] = path.split('/');

  if (kind === 'products') {
    const row = await db.product.findFirst({ where: { slug, status: 'PUBLISHED' }, include: productInclude });
    if (!row) return null;
    const p = toPublicProduct(row, await activeOffers());
    const price = (v: (typeof p.variants)[number]) => ((v.offerPriceFils ?? v.priceFils) / 100).toFixed(2);
    title = `${pick(p.seoTitle, p.seoTitleAr) || pick(p.nameEn, p.nameAr)} · ${brand}`;
    description = pick(p.seoDescription, p.seoDescriptionAr) || pick(p.descriptionEn, p.descriptionAr);
    image = p.images[0]?.url ?? image;
    body = `<ul>${p.variants.map((v) => `<li>${escapeHtml(pick(v.labelEn, v.labelAr))}: AED ${price(v)}${v.inStock ? '' : ` (${lang === 'ar' ? 'نفدت الكمية' : 'sold out'})`}</li>`).join('')}</ul>`;
    data = jsonLd({
      '@context': 'https://schema.org', '@type': 'Product', name: p.nameEn, description: p.descriptionEn ?? undefined, brand: { '@type': 'Brand', name: 'LEEDUH' }, image: p.images.map((i) => absolute(i.url)),
      offers: p.variants.map((v) => ({ '@type': 'Offer', sku: v.sku, price: price(v), priceCurrency: 'AED', availability: `https://schema.org/${v.inStock ? 'InStock' : 'OutOfStock'}`, url: absolute(path) })),
    });
  } else if (kind === 'pages') {
    const page = await db.contentPage.findFirst({ where: { slug, published: true } });
    if (!page) return null;
    title = `${pick(page.titleEn, page.titleAr)} · ${brand}`;
    description = pick(page.seoDescriptionEn, page.seoDescriptionAr) || pick(page.bodyEn, page.bodyAr).replace(/^## .*$/gm, '').trim().slice(0, 160);
    body = pick(page.bodyEn, page.bodyAr).split(/\n\s*\n/).map((b) => (b.startsWith('## ') ? `<h2>${escapeHtml(b.slice(3))}</h2>` : `<p>${escapeHtml(b)}</p>`)).join('');
  }
  const url = absolute(path);
  const here = lang === 'ar' ? `${url}?lang=ar` : url;
  const meta = (key: 'name' | 'property', name: string, value: string) => (value ? `<meta ${key}="${name}" content="${escapeHtml(value)}">` : '');
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>${meta('name', 'description', description)}${seo.allowIndexing ? '' : meta('name', 'robots', 'noindex')}
<link rel="canonical" href="${here}"><link rel="alternate" hreflang="en" href="${url}"><link rel="alternate" hreflang="ar" href="${url}?lang=ar"><link rel="alternate" hreflang="x-default" href="${url}">
${meta('property', 'og:type', kind === 'products' ? 'product' : 'website')}${meta('property', 'og:site_name', brand)}${meta('property', 'og:title', title)}${meta('property', 'og:description', description)}${meta('property', 'og:url', here)}${meta('property', 'og:locale', lang === 'ar' ? 'ar_AE' : 'en_AE')}${meta('property', 'og:image', image && absolute(image))}${meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary')}
${data}</head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p>${body}<p><a href="${here}">${escapeHtml(brand)}</a></p></body></html>`;
}
