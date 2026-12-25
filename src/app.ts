import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { db } from './config/database.ts';
import { allowedOrigins, env } from './config/env.ts';
import { logger } from './config/logger.ts';
import { errorHandler, notFoundHandler } from './middleware/errors.ts';
import { limiter, requireTrustedOrigin } from './middleware/security.ts';
import { accountRoutes } from './modules/auth/account.routes.ts';
import { adminRoutes } from './modules/admin/admin.routes.ts';
import { authRoutes } from './modules/auth/auth.routes.ts';
import { loadUser } from './modules/auth/session.ts';
import { publicRoutes } from './modules/marketing/public.routes.ts';
import { contentRoutes } from './modules/content/content.routes.ts';
import { LOCAL_MEDIA_DIR } from './modules/media/storage.ts';
import { reviewRoutes } from './modules/reviews/reviews.routes.ts';
import { catalogRoutes } from './modules/catalog/catalog.routes.ts';
import { shopperRoutes } from './modules/shopper/shopper.routes.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(pinoHttp({ logger, genReqId: () => randomUUID() }));
  app.use(helmet());
  app.use(cors({ origin: [...allowedOrigins], credentials: true }));

  app.get('/health/live', (_req, res) => void res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  });

  const api = Router();
  api.use(limiter(600, 5), requireTrustedOrigin, express.json({ limit: '100kb' }), cookieParser(), loadUser);
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use('/auth', authRoutes);
  api.use('/account', accountRoutes);
  api.use('/admin', adminRoutes);
  if (env.STORAGE_DRIVER === 'local') api.use('/media', express.static(LOCAL_MEDIA_DIR, { index: false, setHeaders: (res) => void res.set('Cache-Control', 'public, max-age=31536000, immutable') }));
  api.use(contentRoutes, reviewRoutes, catalogRoutes, shopperRoutes, publicRoutes);
  app.use('/api/v1', api);

  app.use(notFoundHandler, errorHandler);
  return app;
}
