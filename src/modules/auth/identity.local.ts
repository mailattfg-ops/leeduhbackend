import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { conflict } from '../../common/errors.ts';
import { newToken } from '../../common/tokens.ts';
import { env } from '../../config/env.ts';
import type { IdentityProvider } from './identity.ts';

/**
 * Development and test stand-in for Supabase Auth. config/env.ts refuses it in production.
 * Email links are not sent; tokens are readable through `localTokens` (tests) or the console (development).
 */
interface LocalUser { id: string; email: string; salt: string; hash: string; totp?: { id: string; secret: string; verified: boolean } }
export const localTokens = new Map<string, string>();

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** RFC 6238 with the settings authenticator apps expect: SHA-1, 30 seconds, 6 digits. */
export function totpCode(secret: string, at = Date.now()) {
  const bits = [...secret].map((c) => BASE32.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const value = mac.readUInt32BE((mac.at(-1) ?? 0) & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}
const codeMatches = (secret: string, code: string) => [-1, 0, 1].some((step) => totpCode(secret, Date.now() + step * 30_000) === code);

export function localIdentity(): IdentityProvider {
  const file = 'storage-dev/auth.json';
  const persist = env.NODE_ENV !== 'test';
  const users: LocalUser[] = persist && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as LocalUser[]) : [];
  const save = () => {
    if (!persist) return;
    mkdirSync('storage-dev', { recursive: true });
    writeFileSync(file, JSON.stringify(users));
  };
  const digest = (password: string, salt: string) => scryptSync(password, salt, 32).toString('hex');
  const byEmail = (email: string) => users.find((u) => u.email === email);

  const check = (email: string, password: string) => {
    const user = byEmail(email);
    return user && timingSafeEqual(Buffer.from(user.hash), Buffer.from(digest(password, user.salt))) ? user : null;
  };

  return {
    signUp: async ({ email, password }) => {
      if (byEmail(email)) return null;
      const salt = randomBytes(16).toString('hex');
      const user = { id: randomUUID(), email, salt, hash: digest(password, salt) };
      users.push(user);
      save();
      return { identity: { id: user.id, email }, needsVerification: false };
    },
    signIn: async ({ email, password }, code) => {
      const user = check(email, password);
      if (!user) return null;
      const identity = { id: user.id, email };
      if (!user.totp?.verified) return { identity, mfa: 'none' };
      if (!code) return { identity, mfa: 'required' };
      return { identity, mfa: codeMatches(user.totp.secret, code) ? 'passed' : 'invalid' };
    },
    enrolMfa: async ({ email, password }) => {
      const user = check(email, password);
      if (!user) return null;
      if (user.totp?.verified) throw conflict('MFA_ENABLED', 'Two-step sign-in is already on');
      user.totp = { id: randomUUID(), secret: [...randomBytes(32)].map((b) => BASE32[b & 31]).join(''), verified: false };
      save();
      return { factorId: user.totp.id, secret: user.totp.secret, qr: null };
    },
    activateMfa: async ({ email, password }, factorId, code) => {
      const user = check(email, password);
      if (user?.totp?.id !== factorId || !codeMatches(user.totp.secret, code)) return false;
      user.totp.verified = true;
      save();
      return true;
    },
    resetMfa: async (userId) => {
      delete users.find((u) => u.id === userId)?.totp;
      save();
    },
    verifyEmailToken: async (token) => {
      const user = users.find((u) => u.id === localTokens.get(token));
      localTokens.delete(token);
      return user ? { id: user.id, email: user.email } : null;
    },
    sendRecovery: async (email) => {
      const user = byEmail(email);
      if (!user) return;
      const token = newToken();
      localTokens.set(token, user.id);
      if (persist) console.log(`[dev auth] reset link: ${env.FRONTEND_URL}/auth/reset?token_hash=${token}&type=recovery`);
    },
    setPassword: async (userId, password) => {
      const user = users.find((u) => u.id === userId);
      if (!user) throw new Error('Unknown local user');
      user.salt = randomBytes(16).toString('hex');
      user.hash = digest(password, user.salt);
      save();
    },
  };
}
