import { createClient } from '@supabase/supabase-js';
import { badRequest } from '../../common/errors.ts';
import { env } from '../../config/env.ts';
import { localIdentity } from './identity.local.ts';

export interface Identity {
  id: string;
  email: string;
}

/** The identity provider owns passwords and email verification; the app owns profiles, roles and sessions. */
export interface IdentityProvider {
  /** Returns null when the address is already registered, so callers can answer identically. */
  signUp(email: string, password: string, fullName: string): Promise<{ identity: Identity; needsVerification: boolean } | null>;
  /** Returns null for any wrong or unverified credentials. */
  verifyPassword(email: string, password: string): Promise<Identity | null>;
  /** Consumes the single-use token from a verification or recovery email. */
  verifyEmailToken(tokenHash: string, type: 'email' | 'recovery'): Promise<Identity | null>;
  sendRecovery(email: string): Promise<void>;
  setPassword(userId: string, password: string): Promise<void>;
  /** PKCE: `state` holds the code verifier and must come back from the same browser. */
  startGoogle?(redirectTo: string): Promise<{ url: string; state: string }>;
  finishGoogle?(code: string, state: string): Promise<(Identity & { fullName: string }) | null>;
}

function supabaseIdentity(): IdentityProvider {
  // A fresh client per call: supabase-js keeps the signed-in user in memory, which must never be shared between requests.
  const client = (key: string | undefined) =>
    createClient(env.SUPABASE_URL ?? '', key ?? '', { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  /** A client whose only memory is the given map, so the verifier can travel in the visitor's own cookie. */
  const pkce = (memory: Map<string, string>) =>
    createClient(env.SUPABASE_URL ?? '', env.SUPABASE_PUBLISHABLE_KEY ?? '', {
      auth: {
        flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false, persistSession: true,
        storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) },
      },
    });
  const pub = () => client(env.SUPABASE_PUBLISHABLE_KEY);
  const toIdentity = (user: { id: string; email?: string } | null | undefined): Identity | null =>
    user?.email ? { id: user.id, email: user.email.toLowerCase() } : null;

  return {
    async signUp(email, password, fullName) {
      const { data, error } = await pub().auth.signUp({ email, password, options: { data: { fullName }, emailRedirectTo: `${env.FRONTEND_URL}/auth/confirm` } });
      if (error?.code === 'user_already_exists') return null;
      if (error?.code === 'weak_password') throw badRequest('WEAK_PASSWORD', 'Please choose a stronger password');
      if (error) throw error;
      // Supabase answers existing confirmed addresses with a user that has no identities.
      const identity = data.user?.identities?.length ? toIdentity(data.user) : null;
      return identity && { identity, needsVerification: !data.session };
    },
    async verifyPassword(email, password) {
      const { data, error } = await pub().auth.signInWithPassword({ email, password });
      if (error) {
        if (error.status && error.status < 500) return null;
        throw error;
      }
      return toIdentity(data.user);
    },
    async verifyEmailToken(tokenHash, type) {
      const { data, error } = await pub().auth.verifyOtp({ token_hash: tokenHash, type });
      return error ? null : toIdentity(data.user);
    },
    async sendRecovery(email) {
      const { error } = await pub().auth.resetPasswordForEmail(email, { redirectTo: `${env.FRONTEND_URL}/auth/reset` });
      if (error) throw error;
    },
    async setPassword(userId, password) {
      const { error } = await client(env.SUPABASE_SECRET_KEY).auth.admin.updateUserById(userId, { password });
      if (error?.code === 'weak_password' || error?.code === 'same_password') throw badRequest('WEAK_PASSWORD', 'Please choose a different, stronger password');
      if (error) throw error;
    },
    async startGoogle(redirectTo) {
      const memory = new Map<string, string>();
      const { data, error } = await pkce(memory).auth.signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } });
      if (error) throw error;
      return { url: data.url, state: Buffer.from(JSON.stringify([...memory])).toString('base64url') };
    },
    async finishGoogle(code, state) {
      const memory = new Map(JSON.parse(Buffer.from(state, 'base64url').toString()) as [string, string][]);
      const { data, error } = await pkce(memory).auth.exchangeCodeForSession(code);
      if (error) return null;
      const id = toIdentity(data.user);
      const name: unknown = data.user.user_metadata['full_name'];
      return id && { ...id, fullName: typeof name === 'string' ? name.slice(0, 120) : '' };
    },
  };
}

export const identity: IdentityProvider = env.AUTH_DRIVER === 'supabase' ? supabaseIdentity() : localIdentity();
