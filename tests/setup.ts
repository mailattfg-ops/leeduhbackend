import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, inject } from 'vitest';
import { pgUrl } from '../scripts/pg.ts';

// Runs before the test file's own imports, so config/env.ts sees this file's private database.
const port = inject('pgPort');
const name = `test_${randomUUID().replaceAll('-', '')}`;
const admin = new pg.Client(pgUrl(port, 'postgres'));
await admin.connect();
// Cloning needs exclusive access to the template, so parallel files take turns.
await admin.query('SELECT pg_advisory_lock(1)');
await admin.query(`CREATE DATABASE "${name}" TEMPLATE test_template`);
await admin.query('SELECT pg_advisory_unlock(1)');
await admin.end();

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: pgUrl(port, name),
  FRONTEND_URL: 'http://localhost:5173',
  AUTH_DRIVER: 'local',
  STAFF_MFA_REQUIRED: 'false',
  ORDER_REQUESTS_ENABLED: 'true',
});

afterAll(async () => {
  const { db } = await import('../src/config/database.ts');
  await db.$disconnect();
});
