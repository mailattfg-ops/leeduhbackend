import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError, forbidden } from '../common/errors.ts';
import { allowedOrigins, env } from '../config/env.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** CSRF defence for cookie sessions: browsers always send Origin on cross-site writes. */
export const requireTrustedOrigin: RequestHandler = (req, _res, next) => {
  if (SAFE.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin || !allowedOrigins.has(origin)) return next(forbidden('Untrusted request origin'));
  next();
};

/** `failuresOnly` lets people who type the right thing through as often as they need. */
export const limiter = (limit: number, windowMinutes: number, failuresOnly = false) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit: env.NODE_ENV === 'test' ? 10_000 : limit,
    skipSuccessfulRequests: failuresOnly,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.')),
  });
