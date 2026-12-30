// Public response shapes. tests/openapi.test.ts checks real responses against them.
import { z } from 'zod';
import { CouponType, Emirate, FinancialStatus, FulfillmentStatus, OrderStatus, RequestStatus, RequestType, ReviewStatus, StaffRole } from '../generated/prisma/enums.ts';
import { settingSchemas, type Setting, type SettingKey } from '../modules/settings/settings.service.ts';

const text = z.string();
const optional = z.string().nullable();
const int = z.number().int();
const emirate = z.enum(Emirate);

const Variant = z.strictObject({
  id: text, sku: text, labelEn: text, labelAr: optional, priceFils: int, compareAtFils: int.nullable(), offerPriceFils: int.nullable(), imageUrl: optional, isDefault: z.boolean(), inStock: z.boolean(), lowStock: z.boolean(),
});
const Product = z.strictObject({
  id: text, slug: text, format: text, category: z.strictObject({ slug: text, nameEn: text, nameAr: optional }), collections: z.array(text),
  nameEn: text, nameAr: optional, subtitleEn: optional, subtitleAr: optional, descriptionEn: optional, descriptionAr: optional, familyEn: optional, familyAr: optional,
  topNotesEn: optional, topNotesAr: optional, heartNotesEn: optional, heartNotesAr: optional, baseNotesEn: optional, baseNotesAr: optional, color: optional, highlight: optional,
  badgeEn: optional, badgeAr: optional, featured: z.boolean(), bestseller: z.boolean(), newArrival: z.boolean(), offer: z.strictObject({ nameEn: text, nameAr: optional, percentOff: int }).nullable(), seoTitle: optional, seoDescription: optional, seoTitleAr: optional, seoDescriptionAr: optional,
  images: z.array(z.strictObject({ url: text, srcSet: optional, width: int, height: int, altEn: optional, altAr: optional })), variants: z.array(Variant),
});
const Group = z.strictObject({ id: text, slug: text, nameEn: text, nameAr: optional, sortOrder: int });
const Discount = z.strictObject({ kind: z.enum(['BUNDLE', 'OFFER', 'COUPON']), nameEn: text, nameAr: optional, amountFils: int });
const Cart = z.strictObject({
  items: z.array(z.strictObject({
    variantId: text, productSlug: text, nameEn: text, nameAr: optional, labelEn: text, labelAr: optional, imageUrl: optional, unitPriceFils: int, quantity: int, lineTotalFils: int, available: int,
  })),
  totals: z.strictObject({ subtotalFils: int, discountFils: int, shippingFils: int.nullable(), vatFils: int.nullable(), pricesIncludeVat: z.boolean(), totalFils: int }),
  discounts: z.array(Discount), coupon: z.strictObject({ code: text, type: z.enum(CouponType), problem: z.enum(['INACTIVE', 'USED_UP', 'MINIMUM_NOT_MET', 'NOT_COMBINABLE', 'NOT_ELIGIBLE', 'STANDARD_ONLY']).nullable() }).nullable(), canSubmit: z.boolean(), belowMinimum: z.boolean(), quoteHash: text,
});
const DeliveryAddress = z.strictObject({
  recipientName: text, phone: text, emirate, city: text, area: text, street: text, building: text, apartment: optional, landmark: optional, instructions: optional, coordinates: optional,
});
const Order = z.strictObject({
  reference: text, status: z.enum(OrderStatus), financialStatus: z.enum(FinancialStatus), fulfillmentStatus: z.enum(FulfillmentStatus), createdAt: text,
  customer: z.strictObject({ fullName: text, email: text, phone: text }), address: DeliveryAddress, deliveryMethod: text, currency: text,
  subtotalFils: int, discountFils: int, couponCode: optional, discounts: z.array(Discount), shippingFils: int, vatFils: int.nullable(), pricesIncludeVat: z.boolean().nullable(), totalFils: int,
  shipment: z.strictObject({ courier: text, trackingNumber: optional, trackingUrl: optional, shippedAt: text, estimatedDelivery: optional, notes: optional }).nullable(),
  requests: z.array(z.strictObject({
    id: text, type: z.enum(RequestType), status: z.enum(RequestStatus), reason: text, createdAt: text, returnTracking: optional, items: z.array(z.strictObject({ orderItemId: text, quantity: int })), photos: z.array(text),
  })), allowedRequests: z.array(z.enum(RequestType)),
  items: z.array(z.strictObject({ id: text, sku: text, nameEn: text, nameAr: optional, variantLabel: text, imageUrl: optional, unitPriceFils: int, quantity: int, lineTotalFils: int })),
  history: z.array(z.strictObject({ status: text, at: text })),
});
const Zone = z.strictObject({ emirate, enabled: z.boolean(), standardFils: int.nullable(), expressFils: int.nullable(), freeThresholdFils: int.nullable(), minDays: int.nullable(), maxDays: int.nullable(), minSubtotalFils: int.nullable(), restrictionsEn: optional, restrictionsAr: optional });
/** Settings are published as they are stored, so their own schemas describe them. */
const publicSetting = <K extends SettingKey>(key: K) => z.strictObject((settingSchemas[key] as unknown as z.ZodObject).shape) as unknown as z.ZodType<Setting<K>, Setting<K>>;
const Settings = z.strictObject({
  store: publicSetting('store'), social: publicSetting('social'), homepage: publicSetting('homepage'), seo: publicSetting('seo'),
  analytics: publicSetting('analytics'), googleSignIn: z.boolean(), orderRequestsEnabled: z.boolean(),
  tax: z.strictObject({ status: z.enum(['UNCONFIGURED', 'NOT_REGISTERED', 'REGISTERED']), pricesIncludeVat: z.boolean() }), shippingZones: z.array(Zone),
});
const User = z.strictObject({ id: text, email: text, fullName: text, phone: optional, locale: text, marketingOptIn: z.boolean(), roles: z.array(z.enum(StaffRole)), permissions: z.array(text), needsMfa: z.boolean() });
const Address = DeliveryAddress.extend({ id: text, isDefault: z.boolean(), createdAt: text, updatedAt: text });
const Bundle = z.strictObject({
  id: text, slug: text, nameEn: text, nameAr: optional, descriptionEn: optional, descriptionAr: optional, imageUrl: optional, chooseCount: int.nullable(), valueFils: int, priceFils: int,
  items: z.array(z.strictObject({ variantId: text, quantity: int, product: Product })),
});
const Reviews = z.strictObject({
  average: z.number().nullable(), count: int, distribution: z.array(z.strictObject({ rating: int, count: int })), items: z.array(z.strictObject({ id: text, author: text, rating: int, title: text, body: text, storeReply: optional, createdAt: text, photos: z.array(text) })),
});
const MyReview = z.strictObject({ canReview: z.boolean(), photos: z.array(text), review: z.strictObject({ rating: int, title: text, body: text, status: z.enum(ReviewStatus) }).nullable() });
const Reminder = z.strictObject({ id: text, remindAt: text, everyDays: int.nullable(), pausedAt: optional, variant: z.strictObject({ labelEn: text, labelAr: optional, product: z.strictObject({ nameEn: text, nameAr: optional, slug: text }) }) });
const Page = z.strictObject({ slug: text, titleEn: text, titleAr: optional, bodyEn: text, bodyAr: optional, seoDescriptionEn: optional, seoDescriptionAr: optional, updatedAt: text });
const PageLink = z.strictObject({ slug: text, titleEn: text, titleAr: optional });

export const models = { Product, Group, Cart, Order, Settings, User, Address, Bundle, Reviews, MyReview, Reminder, Page, PageLink };
export type ModelName = keyof typeof models;
