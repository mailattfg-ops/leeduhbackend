import type { Prisma } from '../../generated/prisma/client.ts';
import type { Discount } from '../promotions/promotions.ts';
import type { Setting } from '../settings/settings.service.ts';
import { photoUrl } from '../media/photos.ts';
import { allowedRequests } from './requests.service.ts';

export const customerOrderInclude = { items: true, history: true, shipment: true, requests: { orderBy: { createdAt: 'asc' }, include: { items: true, photos: { select: { id: true } } } } } satisfies Prisma.OrderInclude;
export type OrderWithDetails = Prisma.OrderGetPayload<{ include: typeof customerOrderInclude }>;

/** Customer-facing order: no staff ids, notes, idempotency data or internal history reasons. */
export function toCustomerOrder(o: OrderWithDetails, policy: Setting<'returns'>) {
  return {
    reference: o.reference, status: o.status, financialStatus: o.financialStatus, fulfillmentStatus: o.fulfillmentStatus, createdAt: o.createdAt,
    customer: { fullName: o.customerName, email: o.customerEmail, phone: o.customerPhone },
    address: {
      recipientName: o.recipientName, phone: o.recipientPhone, emirate: o.emirate, city: o.city, area: o.area, street: o.street,
      building: o.building, apartment: o.apartment, landmark: o.landmark, instructions: o.instructions, coordinates: o.coordinates,
    },
    deliveryMethod: o.deliveryMethod, currency: o.currency, subtotalFils: o.subtotalFils, discountFils: o.discountFils, couponCode: o.couponCode,
    discounts: o.discounts as unknown as Discount[],
    shipment: o.shipment && { courier: o.shipment.courier, trackingNumber: o.shipment.trackingNumber, trackingUrl: o.shipment.trackingUrl, shippedAt: o.shipment.shippedAt, estimatedDelivery: o.shipment.estimatedDelivery, notes: o.shipment.notes },
    requests: o.requests.map((r) => ({
      id: r.id, type: r.type, status: r.status, reason: r.reason, createdAt: r.createdAt, returnTracking: r.returnTracking,
      items: r.items.map((i) => ({ orderItemId: i.orderItemId, quantity: i.quantity })), photos: r.photos.map((p) => photoUrl(p.id)),
    })),
    allowedRequests: allowedRequests(o, policy),
    shippingFils: o.shippingFils, vatFils: o.vatFils, pricesIncludeVat: o.pricesIncludeVat, totalFils: o.totalFils,
    items: o.items.map((i) => ({
      id: i.id, sku: i.sku, nameEn: i.nameEn, nameAr: i.nameAr, variantLabel: i.variantLabel, imageUrl: i.imageUrl,
      unitPriceFils: i.unitPriceFils, quantity: i.quantity, lineTotalFils: i.lineTotalFils,
    })),
    history: o.history
      .filter((h) => h.field !== 'request')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((h) => ({ status: h.toValue, at: h.createdAt })),
  };
}
