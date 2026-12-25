import { Resend } from 'resend';
import { db } from '../../config/database.ts';
import { env } from '../../config/env.ts';
import { logger } from '../../config/logger.ts';
import type { NotificationJob } from '../../generated/prisma/client.ts';
import { abandonedBagEmail, orderEmail, refillEmail } from './templates.ts';

interface Email { subject: string; html: string; text: string }
export type SendEmail = (to: string, email: Email, idempotencyKey: string) => Promise<void>;
const MAX_ATTEMPTS = 5;
const STALE_MS = 3 * 24 * 3_600_000;

/** Null when email is switched off: jobs then wait instead of being lost. */
export function configuredSender(): SendEmail | null {
  if (env.EMAIL_DRIVER === 'log') return async (_to, email, key) => { logger.info({ subject: email.subject, key }, 'Email (log driver, not sent)'); };
  if (env.EMAIL_DRIVER !== 'resend') return null;
  const resend = new Resend(env.RESEND_API_KEY);
  return async (to, email, idempotencyKey) => {
    const { error } = await resend.emails.send({ from: env.EMAIL_FROM ?? '', to, ...email }, { idempotencyKey });
    if (error) throw new Error(`${error.name}: ${error.message}`);
  };
}

async function build(job: NotificationJob): Promise<Email | null> {
  const payload = job.payload as { orderId?: string; userId?: string; reminderId?: string };
  if (payload.orderId) {
    const order = await db.order.findUniqueOrThrow({ where: { id: payload.orderId }, include: { items: true, shipment: true } });
    return orderEmail(job.type, order, order.locale);
  }
  if (job.type === 'ABANDONED_BAG') {
    const user = await db.userProfile.findUnique({ where: { id: payload.userId ?? '' }, include: { shopper: { include: { cartItems: true } } } });
    // Consent and the bag are checked again at sending time.
    return user?.marketingOptIn && !user.disabledAt && user.shopper?.cartItems.length ? abandonedBagEmail(user.fullName, user.locale) : null;
  }
  const reminder = await db.refillReminder.findUnique({ where: { id: payload.reminderId ?? '' }, include: { user: true, variant: { include: { product: true } } } });
  return reminder && !reminder.user.disabledAt && reminder.variant.product.status === 'PUBLISHED' ? refillEmail(reminder.user.fullName, reminder.variant.product, reminder.user.locale) : null;
}

/** Safe with several workers: SKIP LOCKED hands each due job to one of them. */
export async function sendDueEmails(send = configuredSender()) {
  if (!send) return 0;
  const jobs = await db.$queryRaw<NotificationJob[]>`
    UPDATE "NotificationJob" SET "attempts" = "attempts" + 1, "nextRunAt" = now() + interval '5 minutes' * power(3, "attempts")
    WHERE id IN (SELECT id FROM "NotificationJob" WHERE "status" = 'PENDING' AND "nextRunAt" <= now() ORDER BY "nextRunAt" LIMIT 20 FOR UPDATE SKIP LOCKED)
    RETURNING *`;
  let sent = 0;
  for (const job of jobs) {
    try {
      // Turning email on later must not flood customers with old news.
      if (Date.now() - job.createdAt.getTime() > STALE_MS) throw Object.assign(new Error('Too old to send'), { final: true });
      const email = await build(job);
      if (email) await send(job.recipient, email, job.dedupeKey);
      await db.notificationJob.update({ where: { id: job.id }, data: { status: 'SENT', sentAt: new Date(), lastError: email ? null : 'Skipped: no longer relevant' } });
      if (email) sent += 1;
    } catch (err) {
      const final = (err as { final?: boolean }).final === true || job.attempts >= MAX_ATTEMPTS;
      await db.notificationJob.update({ where: { id: job.id }, data: { status: final ? 'FAILED' : 'PENDING', lastError: String(err).slice(0, 500) } });
      logger.warn({ jobId: job.id, type: job.type, attempts: job.attempts, final }, 'Email job failed');
    }
  }
  return sent;
}

/** One reminder per bag, only to customers who opted in, between one and seven days after the last item was added. */
export async function queueReminders(now = new Date()) {
  const day = 24 * 3_600_000;
  const bags = await db.cartItem.groupBy({
    by: ['shopperId'],
    where: { shopper: { user: { marketingOptIn: true, disabledAt: null } } },
    _max: { createdAt: true },
    having: { createdAt: { _max: { lte: new Date(now.getTime() - day), gte: new Date(now.getTime() - 7 * day) } } },
    orderBy: { shopperId: 'asc' }, take: 200,
  });
  const shoppers = await db.shopper.findMany({ where: { id: { in: bags.map((b) => b.shopperId) } }, include: { user: true } });
  const due = await db.refillReminder.findMany({ where: { sentAt: null, remindAt: { lte: now } }, include: { user: true }, take: 200 });
  const { count } = await db.notificationJob.createMany({
    skipDuplicates: true,
    data: [
      ...shoppers.flatMap((s) => (s.user ? [{ dedupeKey: `bag:${s.id}:${bags.find((b) => b.shopperId === s.id)?._max.createdAt?.getTime()}`, type: 'ABANDONED_BAG', recipient: s.user.email, payload: { userId: s.user.id } }] : [])),
      ...due.map((r) => ({ dedupeKey: `refill:${r.id}`, type: 'REFILL_REMINDER', recipient: r.user.email, payload: { reminderId: r.id } })),
    ],
  });
  await db.refillReminder.updateMany({ where: { id: { in: due.map((r) => r.id) } }, data: { sentAt: now } });
  return count;
}
