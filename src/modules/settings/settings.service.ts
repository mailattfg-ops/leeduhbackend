import { z } from 'zod';
import { env } from '../../config/env.ts';
import { db, type Tx } from '../../config/database.ts';

const text = z.string().trim().max(500).default('');
const link = z.union([z.literal(''), z.url({ protocol: /^https$/ })]).default('');

/** Empty values mean "not configured" and the storefront hides the related element. */
export const settingSchemas = {
  store: z.object({
    announcementEn: text, announcementAr: text, contactEmail: z.union([z.literal(''), z.email()]).default(''),
    contactPhone: text, whatsapp: z.string().regex(/^(\+\d{8,15})?$/).default(''), addressEn: text, addressAr: text, hoursEn: text, hoursAr: text,
  }),
  social: z.object({ instagram: link, facebook: link, tiktok: link, youtube: link, linkedin: link }),
  tax: z
    .object({
      status: z.enum(['UNCONFIGURED', 'NOT_REGISTERED', 'REGISTERED']).default('UNCONFIGURED'),
      rateBps: z.number().int().min(0).max(10_000).default(500),
      pricesIncludeVat: z.boolean().default(true),
      trn: z.string().regex(/^(\d{15})?$/).default(''),
      legalName: text,
    })
    .refine((t) => t.status !== 'REGISTERED' || (t.trn && t.legalName), 'A registered merchant needs a 15-digit TRN and legal name'),
  /** Homepage switches and hero text; empty text keeps the designed default. */
  homepage: z.object({
    heroTitleEn: text, heroTitleAr: text, showHero: z.boolean().default(true), showRecommended: z.boolean().default(true), showCategories: z.boolean().default(true), showSets: z.boolean().default(true),
  }),
  /** Loaded only after the visitor accepts; empty means no analytics and no banner. */
  analytics: z.object({ gaMeasurementId: z.string().regex(/^(G-[A-Z0-9]{4,20})?$/).default('') }),
  checkout: z.object({ reservationHours: z.number().int().min(1).max(168).default(48) }),
} as const;

export type SettingKey = keyof typeof settingSchemas;
export type Setting<K extends SettingKey> = z.output<(typeof settingSchemas)[K]>;

export async function getSetting<K extends SettingKey>(key: K, client: Tx = db): Promise<Setting<K>> {
  const row = await client.storeSetting.findUnique({ where: { key } });
  return settingSchemas[key].parse(row?.value ?? {}) as Setting<K>;
}

export async function getPublicSettings() {
  const [store, social, tax, homepage, analytics, zones] = await Promise.all([
    getSetting('store'),
    getSetting('social'),
    getSetting('tax'),
    getSetting('homepage'),
    getSetting('analytics'),
    db.shippingZone.findMany({ where: { enabled: true }, orderBy: { emirate: 'asc' } }),
  ]);
  return { store, social, homepage, analytics, googleSignIn: env.GOOGLE_AUTH_ENABLED, orderRequestsEnabled: env.ORDER_REQUESTS_ENABLED, tax: { status: tax.status, pricesIncludeVat: tax.pricesIncludeVat }, shippingZones: zones };
}
