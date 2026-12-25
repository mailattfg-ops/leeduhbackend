import type { Prisma } from '../../generated/prisma/client.ts';
import type { Discount } from '../promotions/promotions.ts';
import { allowedRequests } from './requests.service.ts';

export const customerOrderInclude = { items: true, history: true, shipment: true, requests: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.OrderInclude;
type OrderWithDetails = Prisma.OrderGetPayload<{ include: typeof customerOrderInclude }>;

/** Customer-facing order: no staff ids, notes, idempotency data or internal history reasons. */
export function toCustomerOrder(o: OrderWithDetails) {
  return {
    reference: o.reference, status: o.status, financialStatus: o.financialStatus, fulfillmentStatus: o.fulfillmentStatus, createdAt: o.createdAt,
    customer: { fullName: o.customerName, email: o.customerEmail, phone: o.customerPhone },
    address: {
      recipientName: o.recipientName, phone: o.recipientPhone, emirate: o.emirate, city: o.city, area: o.area, street: o.street,
      building: o.building, apartment: o.apartment, landmark: o.landmark, instructions: o.instructions,
    },
    deliveryMethod: o.deliveryMethod, currency: o.currency, subtotalFils: o.subtotalFils, discountFils: o.discountFils, couponCode: o.couponCode,
    discounts: o.discounts as unknown as Discount[],
    shipment: o.shipment && { courier: o.shipment.courier, trackingNumber: o.shipment.trackingNumber, trackingUrl: o.shipment.trackingUrl, shippedAt: o.shipment.shippedAt },
    requests: o.requests.map((r) => ({ type: r.type, status: r.status, reason: r.reason, createdAt: r.createdAt })), allowedRequests: allowedRequests(o),
    shippingFils: o.shippingFils, vatFils: o.vatFils, pricesIncludeVat: o.pricesIncludeVat, totalFils: o.totalFils,
    items: o.items.map((i) => ({
      sku: i.sku, nameEn: i.nameEn, nameAr: i.nameAr, variantLabel: i.variantLabel, imageUrl: i.imageUrl,
      unitPriceFils: i.unitPriceFils, quantity: i.quantity, lineTotalFils: i.lineTotalFils,
    })),
    history: o.history
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((h) => ({ status: h.toValue, at: h.createdAt })),
  };
}
