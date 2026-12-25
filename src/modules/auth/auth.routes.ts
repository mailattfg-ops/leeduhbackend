import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppError, badRequest, forbidden, notFound } from '../../common/errors.ts';
import { ok } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { limiter } from '../../middleware/security.ts';
import { mergeGuest } from '../shopper/shopper.service.ts';
import { identity, type Identity } from './identity.ts';
import { cookieOptions, currentUser, endSession, readCookie, sessionHasMfa, startSession } from './session.ts';

const email = z.email().max(254).toLowerCase();
const newPassword = z.string().min(10, 'Use at least 10 characters').max(128);
const fullName = z.string().trim().min(1).max(120);

export const authRoutes = Router();
/** Guessing a password, code or link. */
const attempts = limiter(10, 15, true);
/** Each of these can send an email, so every call counts. */
const emails = limiter(10, 15);

const ensureProfile = (id: Identity, name = '') =>
  db.userProfile.upsert({ where: { id: id.id }, create: { id: id.id, email: id.email, fullName: name }, update: {} });

export const registerBody = z.object({ email, password: newPassword, fullName });
authRoutes.post('/register', emails, async (req, res) => {
  const body = registerBody.parse(req.body);
  const created = await identity.signUp({ ...body, ip: req.ip }, body.fullName);
  if (created) await ensureProfile(created.identity, body.fullName);
  // Same answer for new and existing addresses: never reveal who has an account.
  ok(res, null, 'If this email is new, your account is ready. Check your inbox if verification is needed, then sign in.', 202);
});

const password = z.string().min(1).max(128);
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digits from your app');
const isStaff = async (userId: string) => (await db.userRole.count({ where: { userId } })) > 0;
const recordStaff = (req: Request, userId: string, action: string) =>
  db.auditLog.create({ data: { actorId: userId, action, entity: 'UserProfile', entityId: userId, requestId: String(req.id) } });

export const loginBody = z.object({ email, password, code: code.optional() });
authRoutes.post('/login', attempts, async (req, res) => {
  const body = loginBody.parse(req.body);
  const result = await identity.signIn({ ...body, ip: req.ip }, body.code);
  const profile = result && (await ensureProfile(result.identity));
  if (!profile || profile.disabledAt) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  if (result.mfa === 'required') throw new AppError(401, 'MFA_REQUIRED', 'Enter the code from your authenticator app');
  if (result.mfa === 'invalid') throw new AppError(401, 'MFA_INVALID', 'That code is not right. Please try the newest one.');
  await startSession(req, res, profile.id, result.mfa === 'passed');
  await mergeGuest(req, res, profile.id);
  if (await isStaff(profile.id)) await recordStaff(req, profile.id, 'STAFF_LOGIN');
  ok(res, { fullName: profile.fullName });
});

// Two-step sign-in, for staff --------------------------------------------------------------------
const staffOnly = (req: Request) => {
  const user = currentUser(req);
  if (!user.roles.length) throw forbidden();
  return user;
};
export const mfaEnrolBody = z.strictObject({ password });
authRoutes.post('/mfa/enrol', attempts, async (req, res) => {
  const user = staffOnly(req);
  const setup = await identity.enrolMfa({ email: user.email, password: mfaEnrolBody.parse(req.body).password, ip: req.ip });
  if (!setup) throw badRequest('INVALID_CREDENTIALS', 'Your current password is incorrect');
  ok(res, setup);
});
export const mfaActivateBody = z.strictObject({ password, factorId: z.uuid(), code });
authRoutes.post('/mfa/activate', attempts, async (req, res) => {
  const user = staffOnly(req);
  const body = mfaActivateBody.parse(req.body);
  if (!(await identity.activateMfa({ email: user.email, password: body.password, ip: req.ip }, body.factorId, body.code))) throw badRequest('MFA_INVALID', 'That code is not right. Please try the newest one.');
  await db.session.deleteMany({ where: { userId: user.id } });
  await startSession(req, res, user.id, true);
  await recordStaff(req, user.id, 'MFA_ENABLE');
  ok(res, null, 'Two-step sign-in is on');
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
  // Google sign-in has no second step here, so staff always use their password and code.
  if (await isStaff(profile.id)) return res.redirect(`${env.FRONTEND_URL}/login?error=staff`);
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
authRoutes.post('/forgot-password', emails, async (req, res) => {
  await identity.sendRecovery(forgotBody.parse(req.body).email, req.ip);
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
  if (!(await identity.signIn({ email: user.email, password: body.currentPassword, ip: req.ip }))) throw badRequest('INVALID_CREDENTIALS', 'Your current password is incorrect');
  const mfa = await sessionHasMfa(req);
  await identity.setPassword(user.id, body.password);
  await db.session.deleteMany({ where: { userId: user.id } });
  await startSession(req, res, user.id, mfa);
  ok(res, null, 'Password updated');
});
