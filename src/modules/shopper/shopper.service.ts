import type { Request, Response } from 'express';
import { conflict, notFound } from '../../common/errors.ts';
import { newToken, sha256 } from '../../common/tokens.ts';
import { db, type Tx } from '../../config/database.ts';
import { cookieOptions, readCookie } from '../auth/session.ts';

const COOKIE = 'ld_guest';
const GUEST_MS = 60 * 24 * 3_600_000;
export const MAX_QUANTITY = 20;

const findGuest = (req: Request) => {
  const token = readCookie(req, COOKIE);
  return token ? db.shopper.findUnique({ where: { guestTokenHash: sha256(token) } }) : null;
};

/** Read-only lookup: browsing never creates rows or cookies. */
export async function findShopper(req: Request) {
  return req.user ? db.shopper.findUnique({ where: { userId: req.user.id } }) : findGuest(req);
}

export async function ensureShopper(req: Request, res: Response) {
  if (req.user) return db.shopper.upsert({ where: { userId: req.user.id }, create: { userId: req.user.id }, update: {} });
  const existing = await findGuest(req);
  if (existing) return existing;
  const token = newToken();
  const shopper = await db.shopper.create({ data: { guestTokenHash: sha256(token) } });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: GUEST_MS });
  return shopper;
}

/** Moves a guest's bag and wishlist into the account after login; quantities add up to the per-item limit. */
export async function mergeGuest(req: Request, res: Response, userId: string) {
  const guest = await findGuest(req);
  if (!guest) return;
  await db.$transaction(async (tx) => {
    const { id } = await tx.shopper.upsert({ where: { userId }, create: { userId }, update: {} });
    await tx.$executeRaw`
      INSERT INTO "CartItem" ("shopperId", "variantId", "quantity", "createdAt")
      SELECT ${id}::uuid, "variantId", "quantity", "createdAt" FROM "CartItem" WHERE "shopperId" = ${guest.id}::uuid
      ON CONFLICT ("shopperId", "variantId") DO UPDATE SET "quantity" = LEAST("CartItem"."quantity" + EXCLUDED."quantity", ${MAX_QUANTITY})`;
    await tx.$executeRaw`
      INSERT INTO "WishlistItem" ("shopperId", "productId", "createdAt")
      SELECT ${id}::uuid, "productId", "createdAt" FROM "WishlistItem" WHERE "shopperId" = ${guest.id}::uuid
      ON CONFLICT DO NOTHING`;
    await tx.shopper.delete({ where: { id: guest.id } });
  });
  res.clearCookie(COOKIE, cookieOptions);
}

export async function setCartItem(shopperId: string, variantId: string, quantity: number, mode: 'add' | 'set') {
  await db.$transaction(async (tx) => {
    const variant = await tx.productVariant.findFirst({
      where: { id: variantId, active: true, product: { status: 'PUBLISHED' } },
      include: { inventory: true },
    });
    if (!variant) throw notFound('Product');
    await tx.$queryRaw`SELECT 1 FROM "Shopper" WHERE id = ${shopperId}::uuid FOR UPDATE`;
    const key = { shopperId_variantId: { shopperId, variantId } };
    const current = mode === 'add' ? ((await tx.cartItem.findUnique({ where: key }))?.quantity ?? 0) : 0;
    const next = Math.min(current + quantity, MAX_QUANTITY);
    const available = availableStock(variant.inventory);
    if (next > available) {
      throw conflict('INSUFFICIENT_STOCK', available ? `Only ${available} available` : 'This size is sold out', { variantId, available });
    }
    await tx.cartItem.upsert({ where: key, create: { shopperId, variantId, quantity: next }, update: { quantity: next } });
  });
}

export const availableStock = (inv: { onHand: number; reserved: number; allocated: number } | null) =>
  inv ? inv.onHand - inv.reserved - inv.allocated : 0;

export const loadCart = (client: Tx, shopperId: string) =>
  client.cartItem.findMany({
    where: { shopperId },
    orderBy: { createdAt: 'asc' },
    include: {
      variant: {
        include: { inventory: true, image: true, product: { include: { collections: true, images: { include: { media: true }, orderBy: { sortOrder: 'asc' }, take: 1 } } } },
      },
    },
  });
export type CartLine = Awaited<ReturnType<typeof loadCart>>[number];
