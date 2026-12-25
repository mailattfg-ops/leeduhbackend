import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import { forbidden, unauthorized } from '../../common/errors.ts';
import { newToken, sha256 } from '../../common/tokens.ts';
import { db } from '../../config/database.ts';
import { env, isProduction } from '../../config/env.ts';
import type { StaffRole } from '../../generated/prisma/enums.ts';
import { permissionsFor, type Permission } from './permissions.ts';

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  locale: string;
  marketingOptIn: boolean;
  roles: StaffRole[];
  permissions: Permission[];
  /** Staff who still have to pass two-step sign-in before the admin area opens. */
  needsMfa: boolean;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: CurrentUser;
  }
}

export const cookieOptions: CookieOptions = { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/' };
const COOKIE = 'ld_session';
const CUSTOMER_MS = 30 * 24 * 3_600_000;
const STAFF_MS = 12 * 3_600_000;

const cookie = (req: Request, name: string) => {
  const value: unknown = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' ? value : undefined;
};
export const readCookie = cookie;

/** Always issues a new token, so a pre-login cookie can never be fixed onto an account. */
export async function startSession(req: Request, res: Response, userId: string, mfa = false) {
  await endSession(req, res);
  const isStaff = (await db.userRole.count({ where: { userId } })) > 0;
  const token = newToken();
  const maxAge = isStaff ? STAFF_MS : CUSTOMER_MS;
  await db.session.create({ data: { tokenHash: sha256(token), userId, mfa, expiresAt: new Date(Date.now() + maxAge) } });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge });
}

export async function endSession(req: Request, res: Response) {
  const token = cookie(req, COOKIE);
  if (token) await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
  res.clearCookie(COOKIE, cookieOptions);
}

export const loadUser: RequestHandler = async (req, _res, next) => {
  const token = cookie(req, COOKIE);
  if (!token) return next();
  const session = await db.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { include: { roles: true } } } });
  if (session && session.expiresAt > new Date() && !session.user.disabledAt) {
    const { id, email, fullName, phone, locale, marketingOptIn } = session.user;
    const roles = session.user.roles.map((r) => r.role);
    req.user = { id, email, fullName, phone, locale, marketingOptIn, roles, permissions: permissionsFor(roles), needsMfa: env.STAFF_MFA_REQUIRED && roles.length > 0 && !session.mfa };
  }
  next();
};

export function currentUser(req: Request): CurrentUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export const sessionHasMfa = async (req: Request) => {
  const token = cookie(req, COOKIE);
  return Boolean(token && (await db.session.findUnique({ where: { tokenHash: sha256(token) } }))?.mfa);
};

export const requirePermission =
  (permission: Permission): RequestHandler =>
  (req, _res, next) => {
    if (!currentUser(req).permissions.includes(permission)) throw forbidden();
    next();
  };
