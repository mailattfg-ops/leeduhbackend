import { createApp } from './app.ts';
import { db } from './config/database.ts';
import { env } from './config/env.ts';
import { logger } from './config/logger.ts';
import { queueLowStock, queueReminders, sendDueEmails } from './modules/notifications/worker.ts';
import { expireReservations } from './modules/orders/order.service.ts';

const server = createApp().listen(env.PORT, () => logger.info(`API listening on port ${env.PORT}`));

const sweep = setInterval(() => {
  Promise.all([queueReminders(), queueLowStock()]).then(() => sendDueEmails()).catch((err: unknown) => logger.error({ err }, 'Email sweep failed'));
  expireReservations().then((n) => n && logger.info(`Expired ${n} order requests`), (err: unknown) => logger.error({ err }, 'Reservation sweep failed'));
}, 60_000);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    clearInterval(sweep);
    server.close(() => void db.$disconnect().then(() => process.exit(0)));
  });
}
