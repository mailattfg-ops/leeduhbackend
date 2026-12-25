import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { newToken } from '../../common/tokens.ts';
import { env } from '../../config/env.ts';
import type { IdentityProvider } from './identity.ts';

/**
 * Development and test stand-in for Supabase Auth. config/env.ts refuses it in production.
 * Email links are not sent; tokens are readable through `localTokens` (tests) or the console (development).
 */
interface LocalUser { id: string; email: string; salt: string; hash: string }
export const localTokens = new Map<string, string>();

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

  return {
    signUp: async (email, password) => {
      if (byEmail(email)) return null;
      const salt = randomBytes(16).toString('hex');
      const user = { id: randomUUID(), email, salt, hash: digest(password, salt) };
      users.push(user);
      save();
      return { identity: { id: user.id, email }, needsVerification: false };
    },
    verifyPassword: async (email, password) => {
      const user = byEmail(email);
      if (!user || !timingSafeEqual(Buffer.from(user.hash), Buffer.from(digest(password, user.salt)))) return null;
      return { id: user.id, email };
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
