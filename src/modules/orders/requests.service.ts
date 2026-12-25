import { conflict, notFound } from '../../common/errors.ts';
import { db } from '../../config/database.ts';
import type { Order } from '../../generated/prisma/client.ts';
import type { RequestType } from '../../generated/prisma/enums.ts';
import { changeOrderStatus } from './order.service.ts';

/** What the customer may ask for in the order's current state. The return window is a policy decision, still unconfirmed. */
export function allowedRequests(o: Pick<Order, 'status' | 'financialStatus' | 'fulfillmentStatus'>): RequestType[] {
  const allowed: RequestType[] = [];
  if (['REQUESTED', 'PENDING', 'CONFIRMED', 'PROCESSING'].includes(o.status) && ['UNFULFILLED', 'PICKING'].includes(o.fulfillmentStatus)) allowed.push('CANCELLATION');
  if (o.fulfillmentStatus === 'DELIVERED') allowed.push('RETURN');
  if (o.financialStatus === 'PAID' && (o.status === 'CANCELLED' || o.fulfillmentStatus === 'RETURNED')) allowed.push('REFUND');
  return allowed;
}

export async function createRequest(order: Order, type: RequestType, reason: string) {
  if (!allowedRequests(order).includes(type)) throw conflict('NOT_ALLOWED', 'This is not possible for the order in its current state');
  if (await db.customerRequest.count({ where: { orderId: order.id, type, status: 'OPEN' } })) throw conflict('ALREADY_REQUESTED', 'We already have this request and will reply soon');
  return db.customerRequest.create({ data: { orderId: order.id, type, reason } });
}

/** Approving a cancellation cancels the order and frees its stock. Nothing here moves money. */
export async function resolveRequest(id: string, status: 'APPROVED' | 'REJECTED', staffNote: string | null, actorId: string) {
  return db.$transaction(async (tx) => {
    const { count } = await tx.customerRequest.updateMany({ where: { id, status: 'OPEN' }, data: { status, staffNote, resolvedAt: new Date(), resolvedBy: actorId } });
    const request = await tx.customerRequest.findUnique({ where: { id } });
    if (!request) throw notFound('Request');
    if (!count) throw conflict('ALREADY_RESOLVED', 'This request was already answered');
    if (status === 'APPROVED' && request.type === 'CANCELLATION') await changeOrderStatus(tx, request.orderId, 'CANCELLED', actorId, `Customer request: ${request.reason}`);
    return request;
  });
}
