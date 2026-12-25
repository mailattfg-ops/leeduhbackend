import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../common/http.ts';
import { db } from '../../config/database.ts';
import { limiter } from '../../middleware/security.ts';
import { phone } from '../orders/order.service.ts';

export const publicRoutes = Router();
const email = z.email().max(254).toLowerCase();
const text = (max: number) => z.string().trim().min(1).max(max);

export const subscribeBody = z.object({ email, consent: z.literal(true) });
publicRoutes.post('/subscribers', limiter(5, 60), async (req, res) => {
  const body = subscribeBody.parse(req.body);
  const consent = { consentAt: new Date(), source: 'footer' };
  await db.subscriber.upsert({ where: { email: body.email }, create: { email: body.email, ...consent }, update: { ...consent, unsubscribedAt: null } });
  ok(res, null, 'Thank you. You are on the list.', 202);
});

export const unsubscribeBody = z.object({ token: z.uuid() });
publicRoutes.post('/subscribers/unsubscribe', limiter(20, 60), async (req, res) => {
  const { token } = unsubscribeBody.parse(req.body);
  await db.subscriber.updateMany({ where: { unsubscribeToken: token }, data: { unsubscribedAt: new Date() } });
  ok(res, null, 'You have been unsubscribed.');
});

export const contactBody = z.object({ fullName: text(120), email, phone: phone.nullish(), subject: text(160), message: text(4000), website: z.string().optional() });
publicRoutes.post('/contact', limiter(5, 60), async (req, res) => {
  // "website" is a hidden field people never see; bots that fill it get a normal-looking answer.
  const { website, ...data } = contactBody.parse(req.body);
  if (!website) await db.contactMessage.create({ data: { ...data, phone: data.phone ?? null } });
  ok(res, null, 'Thank you. We will reply soon.', 202);
});
