import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { db } from '../src/config/database.ts';
import { env } from '../src/config/env.ts';
import { totpCode } from '../src/modules/auth/identity.local.ts';
import { browser, PASSWORD, signedIn } from './helpers.ts';

const code = (error: { body: { error: { code: string } } }) => error.body.error.code;

afterEach(() => void vi.restoreAllMocks());

it('matches the published RFC 6238 test values', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  expect([59, 1_111_111_109, 2_000_000_000].map((s) => totpCode(secret, s * 1000))).toEqual(['287082', '081804', '279037']);
});

it('keeps staff out of the admin area until a code was checked, then asks for one at every sign-in', async () => {
  vi.spyOn(env, 'STAFF_MFA_REQUIRED', 'get').mockReturnValue(true);
  const staff = await signedIn('Staff', 'ORDER_MANAGER');
  expect((await staff.get('/auth/me')).body.data.needsMfa).toBe(true);
  expect(code(await staff.get('/admin/orders').expect(403))).toBe('MFA_SETUP_REQUIRED');
  await staff.post('/auth/mfa/enrol', { password: 'wrong' }).expect(400);
  const { factorId, secret } = (await staff.post('/auth/mfa/enrol', { password: PASSWORD }).expect(200)).body.data;
  const wrong = totpCode(secret, 0);
  await staff.post('/auth/mfa/activate', { password: PASSWORD, factorId, code: wrong }).expect(400);
  await staff.post('/auth/mfa/activate', { password: PASSWORD, factorId, code: totpCode(secret) }).expect(200);
  await staff.get('/admin/orders').expect(200);
  await staff.post('/auth/mfa/enrol', { password: PASSWORD }).expect(409);

  const login = (body: object) => browser().post('/auth/login', { email: staff.email, password: PASSWORD, ...body });
  expect(code(await login({}).expect(401))).toBe('MFA_REQUIRED');
  expect(code(await login({ code: wrong }).expect(401))).toBe('MFA_INVALID');
  expect(code(await login({ password: 'nope', code: totpCode(secret) }).expect(401))).toBe('INVALID_CREDENTIALS');
  const again = browser();
  await again.post('/auth/login', { email: staff.email, password: PASSWORD, code: totpCode(secret) }).expect(200);
  await again.get('/admin/orders').expect(200);
  await again.post('/auth/change-password', { currentPassword: PASSWORD, password: 'another-long-password' }).expect(200);
  await again.get('/admin/orders').expect(200);
});

it('is for staff only, and an owner can reset it', async () => {
  const customer = await signedIn();
  await customer.post('/auth/mfa/enrol', { password: PASSWORD }).expect(403);
  const [owner, staff] = [await signedIn('Owner', 'OWNER'), await signedIn('Staff', 'ADMIN')];
  const { factorId, secret } = (await staff.post('/auth/mfa/enrol', { password: PASSWORD }).expect(200)).body.data;
  await staff.post('/auth/mfa/activate', { password: PASSWORD, factorId, code: totpCode(secret) }).expect(200);
  await staff.delete(`/admin/staff/${owner.id}/mfa`).expect(403);
  await owner.delete(`/admin/staff/${randomUUID()}/mfa`).expect(404);
  await owner.delete(`/admin/staff/${staff.id}/mfa`).expect(200);
  await staff.get('/admin/orders').expect(401);
  await browser().post('/auth/login', { email: staff.email, password: PASSWORD }).expect(200);
  expect(await db.auditLog.count({ where: { action: 'MFA_RESET', entityId: staff.id } })).toBe(1);
});
