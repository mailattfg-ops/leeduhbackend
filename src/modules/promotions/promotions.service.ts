import { badRequest } from '../../common/errors.ts';
import { db, type Tx } from '../../config/database.ts';
import type { Coupon } from '../../generated/prisma/client.ts';
import type { PromoBundle } from './promotions.ts';

export const running = (now = new Date()) => ({
  active: true,
  AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
});

export const activeOffers = (client: Tx = db) => client.offer.findMany({ where: running() });
export const activeBundles = (client: Tx = db): Promise<PromoBundle[]> =>
  client.bundle.findMany({ where: running(), include: { items: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });

/** Why a stored coupon cannot be used right now, or null. The order-size rules live in applyPromotions. */
export async function couponProblem(client: Tx, coupon: Coupon): Promise<'INACTIVE' | 'USED_UP' | null> {
  const now = new Date();
  if (!coupon.active || (coupon.startsAt && coupon.startsAt > now) || (coupon.endsAt && coupon.endsAt <= now)) return 'INACTIVE';
  if (coupon.maxUses !== null && (await client.couponRedemption.count({ where: { couponId: coupon.id, releasedAt: null } })) >= coupon.maxUses) return 'USED_UP';
  return null;
}

/** One answer for unknown, expired and used-up codes, so codes cannot be probed. */
export async function attachCoupon(shopperId: string, code: string) {
  const coupon = await db.coupon.findUnique({ where: { code: code.toUpperCase() } });
  if (!coupon || (await couponProblem(db, coupon))) throw badRequest('INVALID_COUPON', 'This code is not valid');
  await db.shopper.update({ where: { id: shopperId }, data: { couponId: coupon.id } });
}

/** Called with the coupon row locked, so the limits hold under simultaneous orders. */
export async function assertCustomerLimit(tx: Tx, coupon: Coupon, email: string, userId: string | null) {
  if (coupon.maxPerCustomer === null) return;
  const used = await tx.couponRedemption.count({ where: { couponId: coupon.id, releasedAt: null, OR: [{ customerEmail: email }, ...(userId ? [{ userId }] : [])] } });
  if (used >= coupon.maxPerCustomer) throw badRequest('COUPON_LIMIT', 'You have already used this code. Please remove it to continue.');
}
