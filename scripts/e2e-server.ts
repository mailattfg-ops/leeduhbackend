// Disposable API and database for browser tests. Never touches the development database.
//   GET  :4101/ready    everything is up
//   POST :4101/restart  restarts the API process, to prove data survives
//   POST :4101/paid/LD-…  marks an order as paid in this throwaway database; the store itself cannot do that
//   API  :4102          the same store, but staff must use two-step sign-in
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { Client } from 'pg';
import { pgUrl, startPostgres, stopLeftover } from './pg.ts';

const port = 54349;
await stopLeftover('.pgdata-e2e');
const pg = await startPostgres('.pgdata-e2e', port);
const admin = pg.getPgClient();
await admin.connect();
await admin.query('DROP DATABASE IF EXISTS e2e WITH (FORCE)');
await admin.query('CREATE DATABASE e2e');
await admin.end();

const origin = 'http://localhost:5183';
const env = { ...process.env, NODE_ENV: 'test', PORT: '4100', DATABASE_URL: pgUrl(port, 'e2e'), DIRECT_URL: '', FRONTEND_URL: origin, AUTH_DRIVER: 'local', STAFF_MFA_REQUIRED: 'false', ORDER_REQUESTS_ENABLED: 'true' };
const run = (...args: string[]) => execFileSync(process.execPath, args, { env, stdio: 'pipe' });
run('node_modules/prisma/build/index.js', 'migrate', 'deploy');
run('--import', 'tsx', 'scripts/import-catalogue.ts', '--apply');

let api: ChildProcess;
async function start(port: string, extra = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { env: { ...env, PORT: port, ...extra }, stdio: 'inherit' });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`http://127.0.0.1:${port}/health/ready`).then((r) => r.ok, () => false)) return child;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('API did not start');
}
const startApi = async () => { api = await start('4100'); };
const stop = (child: ChildProcess) => new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.kill(); });
const stopApi = () => stop(api);

await startApi();
const strict = await start('4102', { STAFF_MFA_REQUIRED: 'true' });
// Each process keeps its own test passwords, so each person registers where they will sign in.
for (const [name, at] of [['owner', '4100'], ['strict', '4102']] as const) {
  await fetch(`http://127.0.0.1:${at}/api/v1/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ email: `${name}@example.test`, password: 'e2e-owner-password', fullName: `E2E ${name}` }),
  });
  run('--import', 'tsx', 'scripts/create-owner.ts', `${name}@example.test`);
}
async function markPaid(reference: string) {
  const client = new Client({ connectionString: pgUrl(port, 'e2e') });
  await client.connect();
  await client.query(`UPDATE "Order" SET "financialStatus" = 'PAID' WHERE "reference" = $1`, [reference]);
  await client.end();
}

const control = createServer((req, res) => {
  const done = (status: number) => res.writeHead(status).end();
  if (req.url === '/restart' && req.method === 'POST') void stopApi().then(startApi).then(() => done(200), () => done(500));
  else if (req.url?.startsWith('/paid/') && req.method === 'POST') void markPaid(req.url.slice(6)).then(() => done(200), () => done(500));
  else done(200);
}).listen(4101, '127.0.0.1');

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { control.close(); void Promise.all([stopApi(), stop(strict)]).then(() => pg.stop()).then(() => process.exit(0)); });
