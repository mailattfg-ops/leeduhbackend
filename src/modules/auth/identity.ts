import { createClient } from '@supabase/supabase-js';
import { AppError, badRequest, conflict } from '../../common/errors.ts';
import { env } from '../../config/env.ts';
import { localIdentity } from './identity.local.ts';

export interface Identity {
  id: string;
  email: string;
}

/** `required` means the password was right but a code from the authenticator app is still missing. */
export type MfaState = 'none' | 'required' | 'passed' | 'invalid';
export interface Credentials { email: string; password: string; /** The visitor's own address, so the provider limits them and not this server. */ ip: string | undefined }

/** The identity provider owns passwords and email verification; the app owns profiles, roles and sessions. */
export interface IdentityProvider {
  /** Returns null when the address is already registered, so callers can answer identically. */
  signUp(who: Credentials, fullName: string): Promise<{ identity: Identity; needsVerification: boolean } | null>;
  /** Returns null for any wrong or unverified credentials. */
  signIn(who: Credentials, code?: string): Promise<{ identity: Identity; mfa: MfaState } | null>;
  /** Starts two-step sign-in. It has no effect until activateMfa accepts a first code. */
  enrolMfa(who: Credentials): Promise<{ factorId: string; secret: string; qr: string | null } | null>;
  activateMfa(who: Credentials, factorId: string, code: string): Promise<boolean>;
  /** For someone who lost their phone; staff call it through the admin panel or a script. */
  resetMfa(userId: string): Promise<void>;
  /** Consumes the single-use token from a verification or recovery email. */
  verifyEmailToken(tokenHash: string, type: 'email' | 'recovery'): Promise<Identity | null>;
  sendRecovery(email: string, ip: string | undefined): Promise<void>;
  setPassword(userId: string, password: string): Promise<void>;
  /** PKCE: `state` holds the code verifier and must come back from the same browser. */
  startGoogle?(redirectTo: string): Promise<{ url: string; state: string }>;
  finishGoogle?(code: string, state: string): Promise<(Identity & { fullName: string }) | null>;
}

function supabaseIdentity(): IdentityProvider {
  // A fresh client per call: supabase-js keeps the signed-in user in memory, which must never be shared between requests.
  // Supabase counts sign-in attempts per address and only trusts this header next to a secret key.
  const client = (ip?: string) =>
    createClient(env.SUPABASE_URL ?? '', env.SUPABASE_SECRET_KEY ?? '', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { headers: ip ? { 'Sb-Forwarded-For': ip } : {} },
    });
  /** Wrong input is null; being throttled or a provider fault is never reported as a wrong password. */
  const refused = (error: { status?: number | undefined }): null => {
    if (error.status === 429) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.');
    if (error.status && error.status < 500) return null;
    throw error;
  };
  /** A client whose only memory is the given map, so the verifier can travel in the visitor's own cookie. */
  const pkce = (memory: Map<string, string>) =>
    createClient(env.SUPABASE_URL ?? '', env.SUPABASE_PUBLISHABLE_KEY ?? '', {
      auth: {
        flowType: 'pkce', autoRefreshToken: false, detectSessionInUrl: false, persistSession: true,
        storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) },
      },
    });
  const toIdentity = (user: { id: string; email?: string } | null | undefined): Identity | null =>
    user?.email ? { id: user.id, email: user.email.toLowerCase() } : null;

  const verified = async (auth: ReturnType<typeof client>['auth'], factorId: string, code: string) => {
    const { error } = await auth.mfa.challengeAndVerify({ factorId, code });
    if (error) refused(error);
    return !error;
  };

  return {
    async signUp({ email, password, ip }, fullName) {
      const { data, error } = await client(ip).auth.signUp({ email, password, options: { data: { fullName }, emailRedirectTo: `${env.FRONTEND_URL}/auth/confirm` } });
      if (error?.code === 'user_already_exists') return null;
      if (error?.code === 'weak_password') throw badRequest('WEAK_PASSWORD', 'Please choose a stronger password');
      if (error?.status === 429) refused(error);
      if (error) throw error;
      // Supabase answers existing confirmed addresses with a user that has no identities.
      const identity = data.user?.identities?.length ? toIdentity(data.user) : null;
      return identity && { identity, needsVerification: !data.session };
    },
    async signIn({ email, password, ip }, code) {
      const { auth } = client(ip);
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error) return refused(error);
      const id = toIdentity(data.user);
      if (!id) return null;
      const factor = data.user.factors?.find((f) => f.factor_type === 'totp' && f.status === 'verified');
      if (!factor) return { identity: id, mfa: 'none' };
      if (!code) return { identity: id, mfa: 'required' };
      return { identity: id, mfa: (await verified(auth, factor.id, code)) ? 'passed' : 'invalid' };
    },
    async enrolMfa({ email, password, ip }) {
      const { auth } = client(ip);
      const signedIn = await auth.signInWithPassword({ email, password });
      if (signedIn.error) return refused(signedIn.error);
      for (const f of signedIn.data.user.factors ?? []) {
        if (f.status === 'verified') throw conflict('MFA_ENABLED', 'Two-step sign-in is already on');
        // Left over from a setup that was never finished.
        const { error } = await auth.mfa.unenroll({ factorId: f.id });
        if (error) throw error;
      }
      const { data, error } = await auth.mfa.enroll({ factorType: 'totp', issuer: 'LEEDUH' });
      if (error) throw error;
      return { factorId: data.id, secret: data.totp.secret, qr: data.totp.qr_code };
    },
    async activateMfa({ email, password, ip }, factorId, code) {
      const { auth } = client(ip);
      const { error } = await auth.signInWithPassword({ email, password });
      if (error) return Boolean(refused(error));
      return verified(auth, factorId, code);
    },
    async resetMfa(userId) {
      const { mfa } = client().auth.admin;
      const { data, error } = await mfa.listFactors({ userId });
      if (error) throw error;
      for (const { id } of data.factors) {
        const removed = await mfa.deleteFactor({ userId, id });
        if (removed.error) throw removed.error;
      }
    },
    async verifyEmailToken(tokenHash, type) {
      const { data, error } = await client().auth.verifyOtp({ token_hash: tokenHash, type });
      return error ? null : toIdentity(data.user);
    },
    async sendRecovery(email, ip) {
      const { error } = await client(ip).auth.resetPasswordForEmail(email, { redirectTo: `${env.FRONTEND_URL}/auth/reset` });
      if (error?.status === 429) refused(error);
      if (error) throw error;
    },
    async setPassword(userId, password) {
      const { error } = await client().auth.admin.updateUserById(userId, { password });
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
