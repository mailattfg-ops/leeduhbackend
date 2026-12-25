import { badRequest, conflict, notFound } from '../../common/errors.ts';
import type { Tx } from '../../config/database.ts';
import type { FulfillmentStatus } from '../../generated/prisma/enums.ts';
import { dispatchStock, restock } from '../inventory/inventory.service.ts';

const next: Record<FulfillmentStatus, FulfillmentStatus[]> = {
  UNFULFILLED: ['PICKING'],
  PICKING: ['PACKED', 'UNFULFILLED'],
  PACKED: ['SHIPPED'],
  SHIPPED: ['OUT_FOR_DELIVERY', 'DELIVERED', 'RETURNED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'RETURNED'],
  DELIVERED: ['RETURNED'],
  RETURNED: [],
};
export interface FulfilmentInput {
  status: FulfillmentStatus;
  courier?: string | undefined;
  trackingNumber?: string | undefined;
  trackingUrl?: string | undefined;
  reason?: string | undefined;
  restock?: boolean | undefined;
}

/** Manual courier flow. Only genuinely paid orders can enter it; the database enforces the same rule. */
export async function changeFulfilment(tx: Tx, orderId: string, input: FulfilmentInput, actorId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw notFound('Order');
  const { status: to } = input;
  if (order.financialStatus !== 'PAID') throw conflict('PAYMENT_REQUIRED', 'Unpaid orders cannot be prepared or shipped');
  if (order.status !== 'PROCESSING' && !(order.status === 'COMPLETED' && to === 'RETURNED')) throw conflict('INVALID_TRANSITION', 'Move the order to processing first');
  if (!next[order.fulfillmentStatus].includes(to)) throw conflict('INVALID_TRANSITION', `Delivery cannot go from ${order.fulfillmentStatus} to ${to}`);
  if (to === 'SHIPPED') {
    if (!input.courier) throw badRequest('COURIER_REQUIRED', 'Enter the courier name');
    await tx.shipment.create({ data: { orderId, courier: input.courier, trackingNumber: input.trackingNumber ?? null, trackingUrl: input.trackingUrl ?? null } });
    await dispatchStock(tx, orderId, actorId);
    await tx.notificationJob.create({ data: { dedupeKey: `order-shipped:${orderId}`, type: 'ORDER_SHIPPED', recipient: order.customerEmail, payload: { orderId } } });
  }
  if (to === 'RETURNED' && input.restock) await restock(tx, orderId, actorId);
  await tx.orderStatusHistory.create({ data: { orderId, field: 'fulfillment', fromValue: order.fulfillmentStatus, toValue: to, actorId, reason: input.reason ?? null } });
  return tx.order.update({ where: { id: orderId }, data: { fulfillmentStatus: to } });
}
