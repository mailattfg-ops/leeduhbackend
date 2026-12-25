import { conflict } from '../../common/errors.ts';
import type { Tx } from '../../config/database.ts';
import type { AdjustmentType } from '../../generated/prisma/enums.ts';

interface Line {
  variantId: string;
  quantity: number;
}

const onHandOf = async (tx: Tx, variantId: string) => (await tx.inventory.findUniqueOrThrow({ where: { variantId } })).onHand;

/** Conditional updates keep this safe under concurrency; a fixed lock order prevents deadlocks. */
export async function reserveStock(tx: Tx, orderId: string, lines: Line[], expiresAt: Date) {
  for (const { variantId, quantity } of lines.toSorted((a, b) => a.variantId.localeCompare(b.variantId))) {
    const changed = await tx.$executeRaw`
      UPDATE "Inventory" SET "reserved" = "reserved" + ${quantity}, "updatedAt" = now()
      WHERE "variantId" = ${variantId}::uuid AND "onHand" - "reserved" - "allocated" >= ${quantity}`;
    if (!changed) throw conflict('INSUFFICIENT_STOCK', 'An item in your bag just sold out or has fewer left', { variantId });
    await tx.stockReservation.create({ data: { orderId, variantId, quantity, expiresAt } });
    await tx.stockMovement.create({ data: { variantId, orderId, quantity, type: 'RESERVE', onHandAfter: await onHandOf(tx, variantId) } });
  }
}

/** Flipping the reservation row first guarantees each reservation is given back exactly once. */
export async function releaseStock(tx: Tx, orderId: string, actorId?: string) {
  for (const [status, column] of [['ACTIVE', 'reserved'], ['ALLOCATED', 'allocated']] as const) {
    const rows = await tx.stockReservation.updateManyAndReturn({ where: { orderId, status }, data: { status: 'RELEASED' } });
    for (const { variantId, quantity } of rows.toSorted((a, b) => a.variantId.localeCompare(b.variantId))) {
      const { onHand } = await tx.inventory.update({ where: { variantId }, data: { [column]: { decrement: quantity } } });
      await tx.stockMovement.create({ data: { variantId, orderId, quantity, type: 'RELEASE', onHandAfter: onHand, actorId: actorId ?? null } });
    }
  }
}

/** A confirmed order holds its stock without an expiry. */
export async function allocateStock(tx: Tx, orderId: string, actorId: string) {
  const rows = await tx.stockReservation.updateManyAndReturn({ where: { orderId, status: 'ACTIVE' }, data: { status: 'ALLOCATED' } });
  for (const { variantId, quantity } of rows.toSorted((a, b) => a.variantId.localeCompare(b.variantId))) {
    const { onHand } = await tx.inventory.update({
      where: { variantId },
      data: { reserved: { decrement: quantity }, allocated: { increment: quantity } },
    });
    await tx.stockMovement.create({ data: { variantId, orderId, quantity, type: 'ALLOCATE', onHandAfter: onHand, actorId } });
  }
}

export async function adjustStock(tx: Tx, variantId: string, delta: number, reason: string, actorId: string, adjustment: AdjustmentType = 'OTHER') {
  const rows = await tx.$queryRaw<{ onHand: number }[]>`
    UPDATE "Inventory" SET "onHand" = "onHand" + ${delta}, "updatedAt" = now()
    WHERE "variantId" = ${variantId}::uuid AND "onHand" + ${delta} >= "reserved" + "allocated"
    RETURNING "onHand"`;
  const row = rows[0];
  if (!row) throw conflict('INVALID_ADJUSTMENT', 'Stock cannot go below the quantity already held for orders');
  await tx.stockMovement.create({ data: { variantId, quantity: delta, type: 'ADJUSTMENT', adjustment, reason, actorId, onHandAfter: row.onHand } });
  return row.onHand;
}

/** Goods leave the warehouse: held stock and stock on hand both drop. */
export async function dispatchStock(tx: Tx, orderId: string, actorId: string) {
  const rows = await tx.stockReservation.updateManyAndReturn({ where: { orderId, status: 'ALLOCATED' }, data: { status: 'FULFILLED' } });
  for (const { variantId, quantity } of rows.toSorted((a, b) => a.variantId.localeCompare(b.variantId))) {
    const { onHand } = await tx.inventory.update({ where: { variantId }, data: { allocated: { decrement: quantity }, onHand: { decrement: quantity } } });
    await tx.stockMovement.create({ data: { variantId, orderId, quantity: -quantity, type: 'DISPATCH', onHandAfter: onHand, actorId } });
  }
}

/** Returned goods that can be sold again. The reservation remembers how many came back, so no unit is restocked twice. */
export async function restockUnits(tx: Tx, orderId: string, lines: Line[], actorId: string) {
  for (const { variantId, quantity } of lines.toSorted((a, b) => a.variantId.localeCompare(b.variantId))) {
    const changed = await tx.$executeRaw`
      UPDATE "StockReservation" SET "restocked" = "restocked" + ${quantity}
      WHERE "orderId" = ${orderId}::uuid AND "variantId" = ${variantId}::uuid AND "status" = 'FULFILLED' AND "restocked" + ${quantity} <= "quantity"`;
    if (!changed) throw conflict('ALREADY_RESTOCKED', 'More units than were shipped cannot go back into stock');
    const { onHand } = await tx.inventory.update({ where: { variantId }, data: { onHand: { increment: quantity } } });
    await tx.stockMovement.create({ data: { variantId, orderId, quantity, type: 'RESTOCK', onHandAfter: onHand, actorId } });
  }
}

/** The whole parcel came back: everything not already restocked. */
export async function restock(tx: Tx, orderId: string, actorId: string) {
  const rows = await tx.stockReservation.findMany({ where: { orderId, status: 'FULFILLED' } });
  await restockUnits(tx, orderId, rows.map((r) => ({ variantId: r.variantId, quantity: r.quantity - r.restocked })).filter((r) => r.quantity > 0), actorId);
}
