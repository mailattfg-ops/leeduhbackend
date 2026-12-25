import { badRequest, conflict, notFound } from '../../common/errors.ts';
import { db, type Tx } from '../../config/database.ts';
import type { CustomerRequest, Prisma } from '../../generated/prisma/client.ts';
import type { RequestStatus, RequestType } from '../../generated/prisma/enums.ts';
import { restockUnits } from '../inventory/inventory.service.ts';
import { getSetting, type Setting } from '../settings/settings.service.ts';
import { changeOrderStatus } from './order.service.ts';

type OrderForRequests = Prisma.OrderGetPayload<{ include: { items: true; history: true; requests: { include: { items: true } } } }>;
const DAY = 24 * 3_600_000;
export const isOpen = (status: RequestStatus) => status === 'REQUESTED' || status === 'UNDER_REVIEW';

/** Units of each order line that no earlier request of this type covers. */
export function remainingUnits(o: OrderForRequests, type: RequestType) {
  const used = o.requests.filter((r) => r.type === type && r.status !== 'REJECTED').flatMap((r) => r.items);
  return new Map(o.items.map((i) => [i.id, i.quantity - used.filter((u) => u.orderItemId === i.id).reduce((n, u) => n + u.quantity, 0)]));
}

/** What the customer may ask for now. Staff still decide every request. */
export function allowedRequests(o: OrderForRequests, policy: Setting<'returns'>): RequestType[] {
  const allowed: RequestType[] = [];
  const unitsLeft = (type: RequestType) => [...remainingUnits(o, type).values()].some((n) => n > 0);
  if (['REQUESTED', 'PENDING', 'CONFIRMED', 'PROCESSING'].includes(o.status) && ['UNFULFILLED', 'PICKING'].includes(o.fulfillmentStatus)) allowed.push('CANCELLATION');
  const deliveredAt = o.history.find((h) => h.toValue === 'DELIVERED')?.createdAt;
  const inTime = policy.windowDays === null || (deliveredAt && Date.now() <= deliveredAt.getTime() + policy.windowDays * DAY);
  if (o.fulfillmentStatus === 'DELIVERED' && policy.enabled && inTime && unitsLeft('RETURN')) allowed.push('RETURN');
  const cameBack = o.fulfillmentStatus === 'RETURNED' || o.requests.some((r) => r.type === 'RETURN' && ['RECEIVED', 'INSPECTED', 'COMPLETED'].includes(r.status));
  if (o.financialStatus === 'PAID' && (o.status === 'CANCELLED' || cameBack) && unitsLeft('REFUND')) allowed.push('REFUND');
  return allowed;
}

/** The chosen units' share of what was charged for goods. A refund of every unit also covers delivery. */
function amountFor(o: OrderForRequests, items: { orderItemId: string; quantity: number }[], type: RequestType) {
  if (type === 'REFUND' && o.items.every((i) => items.find((x) => x.orderItemId === i.id)?.quantity === i.quantity)) return o.totalFils;
  const goods = items.reduce((sum, x) => sum + (o.items.find((i) => i.id === x.orderItemId)?.unitPriceFils ?? 0) * x.quantity, 0);
  return o.subtotalFils ? Math.round((goods * (o.subtotalFils - o.discountFils)) / o.subtotalFils) : 0;
}

export interface RequestInput { type: RequestType; reason: string; items: { orderItemId: string; quantity: number }[] }

export async function createRequest(orderId: string, { type, reason, items }: RequestInput, policy: Setting<'returns'>) {
  return db.$transaction(async (tx) => {
    // The lock stops two requests from claiming the same units.
    await tx.$queryRaw`SELECT 1 FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, history: true, requests: { include: { items: true } } } });
    if (order.requests.some((r) => r.type === type && isOpen(r.status))) throw conflict('ALREADY_REQUESTED', 'We already have this request and will reply soon');
    if (!allowedRequests(order, policy).includes(type)) throw conflict('NOT_ALLOWED', 'This is not possible for the order in its current state');
    const left = remainingUnits(order, type);
    let chosen = type === 'CANCELLATION' ? [] : items;
    if (type === 'REFUND' && !items.length) chosen = [...left].filter(([, n]) => n > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    if (type === 'RETURN' && !chosen.length) throw badRequest('ITEMS_REQUIRED', 'Choose what you want to return');
    if (new Set(chosen.map((i) => i.orderItemId)).size !== chosen.length || chosen.some((i) => i.quantity > (left.get(i.orderItemId) ?? 0))) throw badRequest('INVALID_ITEMS', 'Choose items and quantities from this order');
    const request = await tx.customerRequest.create({
      data: { orderId, type, reason, requestedFils: type === 'CANCELLATION' ? null : amountFor(order, chosen, type), items: { create: chosen } },
    });
    await tx.orderStatusHistory.create({ data: { orderId, field: 'request', toValue: `${type} REQUESTED`, actorId: order.userId, reason } });
    await queueEmail(tx, request, order.customerEmail, 'REQUEST_RECEIVED');
    const { contactEmail } = await getSetting('store', tx);
    if (contactEmail) await queueEmail(tx, request, contactEmail, 'REQUEST_RECEIVED_STAFF');
    return request;
  });
}

const queueEmail = (tx: Tx, r: CustomerRequest, recipient: string, type: string) =>
  tx.notificationJob.create({ data: { dedupeKey: `${type.toLowerCase()}:${r.id}:${r.status}`, type, recipient, payload: { orderId: r.orderId, requestId: r.id, status: r.status } } });

const afterReview: Partial<Record<RequestStatus, RequestStatus[]>> = { APPROVED: ['RECEIVED'], RECEIVED: ['INSPECTED'], INSPECTED: ['COMPLETED'] };
export const nextRequestStatus = (r: Pick<CustomerRequest, 'type' | 'status'>): RequestStatus[] => {
  if (r.status === 'REQUESTED') return ['UNDER_REVIEW', 'APPROVED', 'REJECTED'];
  if (r.status === 'UNDER_REVIEW') return ['APPROVED', 'REJECTED'];
  return r.type === 'RETURN' ? (afterReview[r.status] ?? []) : [];
};

export interface RequestDecision { status: RequestStatus; staffNote?: string | null | undefined; eligibleFils?: number | undefined; restock?: { orderItemId: string; quantity: number }[] | undefined }

/**
 * Approving a cancellation cancels the order and frees its stock. A return is inspected before anything
 * goes back on sale. Nothing here moves money: an approved refund waits for a payment provider.
 */
export async function updateRequest(id: string, input: RequestDecision, actorId: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "CustomerRequest" WHERE id = ${id}::uuid FOR UPDATE`;
    const request = await tx.customerRequest.findUnique({ where: { id }, include: { items: { include: { orderItem: true } }, order: true } });
    if (!request) throw notFound('Request');
    const { status: to } = input;
    if (!nextRequestStatus(request).includes(to)) throw conflict('INVALID_TRANSITION', 'This request was already answered');

    let eligibleFils = request.eligibleFils;
    if (to === 'APPROVED' && request.type === 'REFUND') {
      eligibleFils = input.eligibleFils ?? request.requestedFils ?? 0;
      if (eligibleFils > request.order.totalFils) throw badRequest('INVALID_AMOUNT', 'The amount cannot be more than the order total');
    }
    if (to === 'INSPECTED') {
      const back = (input.restock ?? []).filter((r) => r.quantity > 0).map((r) => {
        const item = request.items.find((i) => i.orderItemId === r.orderItemId);
        if (!item || r.quantity > item.quantity) throw badRequest('INVALID_ITEMS', 'Choose items and quantities from this return');
        return { ...r, variantId: item.orderItem.variantId };
      });
      await restockUnits(tx, request.orderId, back, actorId);
      for (const { orderItemId, quantity } of back) await tx.customerRequestItem.update({ where: { requestId_orderItemId: { requestId: id, orderItemId } }, data: { restocked: quantity } });
    }
    const decided = to === 'APPROVED' || to === 'REJECTED';
    const updated = await tx.customerRequest.update({
      where: { id },
      data: { status: to, eligibleFils, ...(input.staffNote !== undefined && { staffNote: input.staffNote }), ...(decided && { resolvedAt: new Date(), resolvedBy: actorId }) },
    });
    await tx.orderStatusHistory.create({ data: { orderId: request.orderId, field: 'request', fromValue: `${request.type} ${request.status}`, toValue: `${request.type} ${to}`, actorId, reason: input.staffNote ?? null } });
    // A cancelled order already sends its own email.
    if (to === 'APPROVED' && request.type === 'CANCELLATION') await changeOrderStatus(tx, request.orderId, 'CANCELLED', actorId, `Customer request: ${request.reason}`);
    else if (to !== 'UNDER_REVIEW' && to !== 'INSPECTED') await queueEmail(tx, updated, request.order.customerEmail, 'REQUEST_UPDATED');
    return updated;
  });
}
