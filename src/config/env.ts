import { existsSync } from 'node:fs';
import { z } from 'zod';

if (process.env['NODE_ENV'] !== 'test' && existsSync('.env')) process.loadEnvFile('.env');

const flag = (initial: 'true' | 'false') => z.enum(['true', 'false']).default(initial).transform((v) => v === 'true');
const optional = z.string().optional().transform((v) => v || undefined);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.string().default('info'),
    DATABASE_URL: z.string().min(1),
    DB_POOL_MAX: z.coerce.number().int().positive().default(10),
    FRONTEND_URL: z.url().default('http://localhost:5173'),
    CORS_ORIGINS: z.string().default('').transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    AUTH_DRIVER: z.enum(['local', 'supabase']).default('local'),
    SUPABASE_URL: optional,
    SUPABASE_PUBLISHABLE_KEY: optional,
    SUPABASE_SECRET_KEY: optional,
    /** Staff need an authenticator code to open the admin area. Can only be switched off outside production. */
    STAFF_MFA_REQUIRED: flag('true'),
    /** Also needs the Google provider switched on in Supabase. */
    GOOGLE_AUTH_ENABLED: flag('false'),
    SUPABASE_MEDIA_BUCKET: z.string().default('media'),
    SUPABASE_PRIVATE_BUCKET: z.string().default('customer-photos'),
    STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
    EMAIL_DRIVER: z.enum(['off', 'log', 'resend']).default('off'),
    RESEND_API_KEY: optional,
    EMAIL_FROM: optional,
    ORDER_REQUESTS_ENABLED: flag('false'),
  })
  .superRefine((v, ctx) => {
    if (v.AUTH_DRIVER === 'supabase' && !(v.SUPABASE_URL && v.SUPABASE_PUBLISHABLE_KEY && v.SUPABASE_SECRET_KEY)) {
      ctx.addIssue({ code: 'custom', message: 'AUTH_DRIVER=supabase needs SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY' });
    }
    const refuse = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (v.STORAGE_DRIVER === 'supabase' && !(v.SUPABASE_URL && v.SUPABASE_SECRET_KEY)) refuse('STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SECRET_KEY');
    if (v.NODE_ENV === 'production' && !v.STAFF_MFA_REQUIRED) refuse('STAFF_MFA_REQUIRED cannot be false in production');
    if (v.NODE_ENV === 'production' && v.STORAGE_DRIVER === 'local') refuse('The local storage driver is for development only');
    if (v.GOOGLE_AUTH_ENABLED && v.AUTH_DRIVER !== 'supabase') refuse('GOOGLE_AUTH_ENABLED needs AUTH_DRIVER=supabase');
    if (v.EMAIL_DRIVER === 'resend' && !(v.RESEND_API_KEY && v.EMAIL_FROM)) refuse('EMAIL_DRIVER=resend needs RESEND_API_KEY and EMAIL_FROM');
    if (v.NODE_ENV === 'production' && v.AUTH_DRIVER === 'local') {
      ctx.addIssue({ code: 'custom', message: 'The local auth driver is for development only' });
    }
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Names and reasons only: never echo configuration values.
  throw new Error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';
export const allowedOrigins = new Set([new URL(env.FRONTEND_URL).origin, ...env.CORS_ORIGINS]);
