import { z } from 'zod';
import { env } from '../../config/env.ts';
import { db, type Tx } from '../../config/database.ts';

const text = z.string().trim().max(500).default('');
const link = z.union([z.literal(''), z.url({ protocol: /^https$/ })]).default('');

/** An upload from the media library, an image shipped with the storefront, or empty. */
const image = z.string().max(500).regex(/^$|^\/(?!\/)[\w./%-]+$|^https:\/\/[^\s"'<>\\]+$/, 'Choose an image').default('');
/** A page of this store or a full https address. */
const destination = z.string().max(500).regex(/^$|^\/(?![/\\])\S*$|^https:\/\/\S+$/, 'Start with / or https://').default('');
export const HOME_SECTIONS = ['hero', 'recommended', 'categories', 'collection', 'sets'] as const;
const banner = z.object({ imageUrl: image, mobileImageUrl: image, titleEn: text, titleAr: text, textEn: text, textAr: text, buttonEn: text, buttonAr: text, link: destination }).refine((b) => b.imageUrl, { path: ['imageUrl'], message: 'Choose an image' });

/** Empty values mean "not configured" and the storefront hides the related element. */
export const settingSchemas = {
  store: z.object({
    announcementEn: text, announcementAr: text, contactEmail: z.union([z.literal(''), z.email()]).default(''),
    contactPhone: text, whatsapp: z.string().regex(/^(\+\d{8,15})?$/).default(''), addressEn: text, addressAr: text, hoursEn: text, hoursAr: text,
    nameEn: text, nameAr: text, logoUrl: image, faviconUrl: image, mapUrl: link,
  }),
  seo: z.object({ titleEn: text, titleAr: text, descriptionEn: text, descriptionAr: text, imageUrl: image, allowIndexing: z.boolean().default(true) }),
  social: z.object({ instagram: link, facebook: link, tiktok: link, youtube: link, linkedin: link }),
  tax: z
    .object({
      status: z.enum(['UNCONFIGURED', 'NOT_REGISTERED', 'REGISTERED']).default('UNCONFIGURED'),
      rateBps: z.number().int().min(0).max(10_000).default(500),
      pricesIncludeVat: z.boolean().default(true),
      deliveryTaxed: z.boolean().default(true),
      trn: z.string().regex(/^(\d{15})?$/).default(''),
      legalName: text,
      legalNameAr: text,
      invoicePrefix: z.string().trim().regex(/^[A-Z0-9-]{1,10}$/, 'Use capital letters, digits and -').default('INV-'),
    })
    .refine((t) => t.status !== 'REGISTERED' || (t.trn && t.legalName), 'A registered merchant needs a 15-digit TRN and legal name'),
  /** Empty text keeps the designed default. With no banners the designed slides are shown. */
  homepage: z.object({
    heroTitleEn: text, heroTitleAr: text, showHero: z.boolean().default(true), showRecommended: z.boolean().default(true), showCategories: z.boolean().default(true), showSets: z.boolean().default(true),
    recommendedTitleEn: text, recommendedTitleAr: text, categoriesTextEn: text, categoriesTextAr: text, setsTitleEn: text, setsTitleAr: text,
    /** A collection's address name; empty hides that row. */
    collectionSlug: z.string().regex(/^[a-z0-9-]*$/).max(120).default(''),
    banners: z.array(banner).max(6).default([]),
    order: z.array(z.enum(HOME_SECTIONS)).default([...HOME_SECTIONS]).transform((o) => [...new Set([...o, ...HOME_SECTIONS])]).pipe(z.array(z.enum(HOME_SECTIONS))),
  }),
  /** Loaded only after the visitor accepts; empty means no analytics and no banner. */
  analytics: z.object({
    gaMeasurementId: z.string().regex(/^(G-[A-Z0-9]{4,20})?$/, 'Looks like G-XXXXXXX').default(''), gtmId: z.string().regex(/^(GTM-[A-Z0-9]{4,12})?$/, 'Looks like GTM-XXXXXXX').default(''),
    metaPixelId: z.string().regex(/^(\d{10,20})?$/, 'Only digits').default(''),
  }),
  /** Bag reminders stay off until the business approves marketing email. */
  marketing: z.object({ bagReminders: z.boolean().default(false), bagReminderHours: z.number().int().min(1).max(168).default(24) }),
  checkout: z.object({ reservationHours: z.number().int().min(1).max(168).default(48), orderPrefix: z.string().trim().regex(/^[A-Z]{1,6}$/, 'Use 1 to 6 capital letters').default('LD') }),
  /** A null window means none was decided: requests are accepted and staff judge each one. */
  returns: z.object({ enabled: z.boolean().default(true), windowDays: z.number().int().min(1).max(365).nullable().default(null) }),
} as const;

export type SettingKey = keyof typeof settingSchemas;
export type Setting<K extends SettingKey> = z.output<(typeof settingSchemas)[K]>;

export async function getSetting<K extends SettingKey>(key: K, client: Tx = db): Promise<Setting<K>> {
  const row = await client.storeSetting.findUnique({ where: { key } });
  return settingSchemas[key].parse(row?.value ?? {}) as Setting<K>;
}

export async function getPublicSettings() {
  const [store, social, tax, homepage, analytics, seo, zones] = await Promise.all([
    getSetting('store'),
    getSetting('social'),
    getSetting('tax'),
    getSetting('homepage'),
    getSetting('analytics'),
    getSetting('seo'),
    db.shippingZone.findMany({ where: { enabled: true }, orderBy: { emirate: 'asc' } }),
  ]);
  return { store, social, homepage, analytics, seo, googleSignIn: env.GOOGLE_AUTH_ENABLED, orderRequestsEnabled: env.ORDER_REQUESTS_ENABLED, tax: { status: tax.status, pricesIncludeVat: tax.pricesIncludeVat }, shippingZones: zones };
}
