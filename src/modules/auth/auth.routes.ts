import { Router } from 'express';
import { z } from 'zod';
import { AppError, badRequest, notFound } from '../../common/errors.ts';
import { ok } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { limiter } from '../../middleware/security.ts';
import { mergeGuest } from '../shopper/shopper.service.ts';
import { identity, type Identity } from './identity.ts';
import { cookieOptions, currentUser, endSession, readCookie, startSession } from './session.ts';

const email = z.email().max(254).toLowerCase();
const newPassword = z.string().min(10, 'Use at least 10 characters').max(128);
const fullName = z.string().trim().min(1).max(120);

export const authRoutes = Router();
const attempts = limiter(10, 15);

const ensureProfile = (id: Identity, name = '') =>
  db.userProfile.upsert({ where: { id: id.id }, create: { id: id.id, email: id.email, fullName: name }, update: {} });

export const registerBody = z.object({ email, password: newPassword, fullName });
authRoutes.post('/register', attempts, async (req, res) => {
  const body = registerBody.parse(req.body);
  const created = await identity.signUp(body.email, body.password, body.fullName);
  if (created) await ensureProfile(created.identity, body.fullName);
  // Same answer for new and existing addresses: never reveal who has an account.
  ok(res, null, 'If this email is new, your account is ready. Check your inbox if verification is needed, then sign in.', 202);
});

export const loginBody = z.object({ email, password: z.string().min(1).max(128) });
authRoutes.post('/login', attempts, async (req, res) => {
  const body = loginBody.parse(req.body);
  const id = await identity.verifyPassword(body.email, body.password);
  const profile = id && (await ensureProfile(id));
  if (!profile || profile.disabledAt) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  await startSession(req, res, profile.id);
  await mergeGuest(req, res, profile.id);
  const staff = await db.userRole.count({ where: { userId: profile.id } });
  if (staff) await db.auditLog.create({ data: { actorId: profile.id, action: 'STAFF_LOGIN', entity: 'UserProfile', entityId: profile.id, requestId: String(req.id) } });
  ok(res, { fullName: profile.fullName });
});

// Google sign-in --------------------------------------------------------------------------------
const OAUTH_COOKIE = 'ld_oauth';
const oauthCookie = { ...cookieOptions, path: '/api/v1/auth/google' };
authRoutes.get('/google', attempts, async (_req, res) => {
  if (!env.GOOGLE_AUTH_ENABLED || !identity.startGoogle) throw notFound('Route');
  const { url, state } = await identity.startGoogle(`${env.FRONTEND_URL}/api/v1/auth/google/callback`);
  res.cookie(OAUTH_COOKIE, state, { ...oauthCookie, maxAge: 10 * 60_000 }).redirect(url);
});
authRoutes.get('/google/callback', attempts, async (req, res) => {
  const state = readCookie(req, OAUTH_COOKIE);
  const code = z.string().min(1).max(2000).safeParse(req.query['code']);
  res.clearCookie(OAUTH_COOKIE, oauthCookie);
  const id = env.GOOGLE_AUTH_ENABLED && state && code.success ? await identity.finishGoogle?.(code.data, state) : null;
  const profile = id && (await ensureProfile(id, id.fullName));
  if (!profile || profile.disabledAt) return res.redirect(`${env.FRONTEND_URL}/login?error=google`);
  await startSession(req, res, profile.id);
  await mergeGuest(req, res, profile.id);
  res.redirect(`${env.FRONTEND_URL}/account`);
});

authRoutes.post('/logout', async (req, res) => {
  await endSession(req, res);
  ok(res, null);
});

authRoutes.get('/me', (req, res) => ok(res, req.user ?? null));

export const confirmBody = z.object({ tokenHash: z.string().min(10).max(500) });
authRoutes.post('/confirm', attempts, async (req, res) => {
  const { tokenHash } = confirmBody.parse(req.body);
  const id = await identity.verifyEmailToken(tokenHash, 'email');
  if (!id) throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');
  await ensureProfile(id);
  ok(res, null, 'Email confirmed. You can sign in now.');
});

export const forgotBody = z.object({ email });
authRoutes.post('/forgot-password', attempts, async (req, res) => {
  await identity.sendRecovery(forgotBody.parse(req.body).email);
  ok(res, null, 'If an account exists, a reset link is on its way.', 202);
});

export const resetBody = z.object({ tokenHash: z.string().min(10).max(500), password: newPassword });
authRoutes.post('/reset-password', attempts, async (req, res) => {
  const body = resetBody.parse(req.body);
  const id = await identity.verifyEmailToken(body.tokenHash, 'recovery');
  if (!id) throw badRequest('INVALID_TOKEN', 'This link is invalid or has expired');
  await identity.setPassword(id.id, body.password);
  await db.session.deleteMany({ where: { userId: id.id } });
  ok(res, null, 'Password updated. Please sign in.');
});

export const changePasswordBody = z.object({ currentPassword: z.string().max(128), password: newPassword });
authRoutes.post('/change-password', attempts, async (req, res) => {
  const user = currentUser(req);
  const body = changePasswordBody.parse(req.body);
  if (!(await identity.verifyPassword(user.email, body.currentPassword))) throw badRequest('INVALID_CREDENTIALS', 'Your current password is incorrect');
  await identity.setPassword(user.id, body.password);
  await db.session.deleteMany({ where: { userId: user.id } });
  await startSession(req, res, user.id);
  ok(res, null, 'Password updated');
});
