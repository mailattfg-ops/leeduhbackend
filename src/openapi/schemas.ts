// Public response shapes. tests/openapi.test.ts checks real responses against them.
import { z } from 'zod';
import { Emirate, FinancialStatus, FulfillmentStatus, OrderStatus, RequestStatus, RequestType, ReviewStatus, StaffRole } from '../generated/prisma/enums.ts';

const text = z.string();
const optional = z.string().nullable();
const int = z.number().int();
const emirate = z.enum(Emirate);

const Variant = z.strictObject({
  id: text, sku: text, labelEn: text, labelAr: optional, priceFils: int, compareAtFils: int.nullable(), offerPriceFils: int.nullable(), isDefault: z.boolean(), inStock: z.boolean(), lowStock: z.boolean(),
});
const Product = z.strictObject({
  id: text, slug: text, format: text, category: z.strictObject({ slug: text, nameEn: text, nameAr: optional }), collections: z.array(text),
  nameEn: text, nameAr: optional, subtitleEn: optional, subtitleAr: optional, descriptionEn: optional, descriptionAr: optional, familyEn: optional, familyAr: optional,
  topNotesEn: optional, topNotesAr: optional, heartNotesEn: optional, heartNotesAr: optional, baseNotesEn: optional, baseNotesAr: optional, color: optional, highlight: optional,
  badgeEn: optional, badgeAr: optional, featured: z.boolean(), offer: z.strictObject({ nameEn: text, nameAr: optional, percentOff: int }).nullable(), seoTitle: optional, seoDescription: optional,
  images: z.array(z.strictObject({ url: text, width: int, height: int, altEn: optional, altAr: optional })), variants: z.array(Variant),
});
const Group = z.strictObject({ id: text, slug: text, nameEn: text, nameAr: optional, sortOrder: int });
const Discount = z.strictObject({ kind: z.enum(['BUNDLE', 'OFFER', 'COUPON']), nameEn: text, nameAr: optional, amountFils: int });
const Cart = z.strictObject({
  items: z.array(z.strictObject({
    variantId: text, productSlug: text, nameEn: text, nameAr: optional, labelEn: text, labelAr: optional, imageUrl: optional, unitPriceFils: int, quantity: int, lineTotalFils: int, available: int,
  })),
  totals: z.strictObject({ subtotalFils: int, discountFils: int, shippingFils: int.nullable(), vatFils: int.nullable(), pricesIncludeVat: z.boolean(), totalFils: int }),
  discounts: z.array(Discount), coupon: z.strictObject({ code: text, problem: z.enum(['INACTIVE', 'USED_UP', 'MINIMUM_NOT_MET', 'NOT_COMBINABLE']).nullable() }).nullable(), canSubmit: z.boolean(), quoteHash: text,
});
const DeliveryAddress = z.strictObject({
  recipientName: text, phone: text, emirate, city: text, area: text, street: text, building: text, apartment: optional, landmark: optional, instructions: optional,
});
const Order = z.strictObject({
  reference: text, status: z.enum(OrderStatus), financialStatus: z.enum(FinancialStatus), fulfillmentStatus: z.enum(FulfillmentStatus), createdAt: text,
  customer: z.strictObject({ fullName: text, email: text, phone: text }), address: DeliveryAddress, deliveryMethod: text, currency: text,
  subtotalFils: int, discountFils: int, couponCode: optional, discounts: z.array(Discount), shippingFils: int, vatFils: int.nullable(), pricesIncludeVat: z.boolean().nullable(), totalFils: int,
  shipment: z.strictObject({ courier: text, trackingNumber: optional, trackingUrl: optional, shippedAt: text }).nullable(),
  requests: z.array(z.strictObject({ type: z.enum(RequestType), status: z.enum(RequestStatus), reason: text, createdAt: text })), allowedRequests: z.array(z.enum(RequestType)),
  items: z.array(z.strictObject({ sku: text, nameEn: text, nameAr: optional, variantLabel: text, imageUrl: optional, unitPriceFils: int, quantity: int, lineTotalFils: int })),
  history: z.array(z.strictObject({ status: text, at: text })),
});
const Zone = z.strictObject({ emirate, enabled: z.boolean(), standardFils: int.nullable(), expressFils: int.nullable(), freeThresholdFils: int.nullable(), minDays: int.nullable(), maxDays: int.nullable() });
const Settings = z.strictObject({
  store: z.strictObject({ announcementEn: text, announcementAr: text, contactEmail: text, contactPhone: text, whatsapp: text, addressEn: text, addressAr: text, hoursEn: text, hoursAr: text }),
  social: z.strictObject({ instagram: text, facebook: text, tiktok: text, youtube: text, linkedin: text }),
  homepage: z.strictObject({ heroTitleEn: text, heroTitleAr: text, showHero: z.boolean(), showRecommended: z.boolean(), showCategories: z.boolean(), showSets: z.boolean() }),
  analytics: z.strictObject({ gaMeasurementId: text }), googleSignIn: z.boolean(), orderRequestsEnabled: z.boolean(),
  tax: z.strictObject({ status: z.enum(['UNCONFIGURED', 'NOT_REGISTERED', 'REGISTERED']), pricesIncludeVat: z.boolean() }), shippingZones: z.array(Zone),
});
const User = z.strictObject({ id: text, email: text, fullName: text, phone: optional, locale: text, marketingOptIn: z.boolean(), roles: z.array(z.enum(StaffRole)), permissions: z.array(text) });
const Address = DeliveryAddress.extend({ id: text, isDefault: z.boolean(), createdAt: text, updatedAt: text });
const Bundle = z.strictObject({
  id: text, slug: text, nameEn: text, nameAr: optional, descriptionEn: optional, descriptionAr: optional, valueFils: int, priceFils: int,
  items: z.array(z.strictObject({ variantId: text, quantity: int, product: Product })),
});
const Reviews = z.strictObject({
  average: z.number().nullable(), count: int, items: z.array(z.strictObject({ id: text, author: text, rating: int, title: text, body: text, storeReply: optional, createdAt: text })),
});
const MyReview = z.strictObject({ canReview: z.boolean(), review: z.strictObject({ rating: int, title: text, body: text, status: z.enum(ReviewStatus) }).nullable() });
const Reminder = z.strictObject({ id: text, remindAt: text, variant: z.strictObject({ labelEn: text, labelAr: optional, product: z.strictObject({ nameEn: text, nameAr: optional, slug: text }) }) });
const Page = z.strictObject({ slug: text, titleEn: text, titleAr: optional, bodyEn: text, bodyAr: optional, updatedAt: text });
const PageLink = z.strictObject({ slug: text, titleEn: text, titleAr: optional });

export const models = { Product, Group, Cart, Order, Settings, User, Address, Bundle, Reviews, MyReview, Reminder, Page, PageLink };
export type ModelName = keyof typeof models;
