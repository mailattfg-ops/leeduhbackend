// Disposable API and database for browser tests. Never touches the development database.
//   GET  :4101/ready    everything is up
//   POST :4101/restart  restarts the API process, to prove data survives
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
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
const env = { ...process.env, NODE_ENV: 'test', PORT: '4100', DATABASE_URL: pgUrl(port, 'e2e'), DIRECT_URL: '', FRONTEND_URL: origin, AUTH_DRIVER: 'local', ORDER_REQUESTS_ENABLED: 'true' };
const run = (...args: string[]) => execFileSync(process.execPath, args, { env, stdio: 'pipe' });
run('node_modules/prisma/build/index.js', 'migrate', 'deploy');
run('--import', 'tsx', 'scripts/import-catalogue.ts', '--apply');

let api: ChildProcess;
async function startApi() {
  api = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { env, stdio: 'inherit' });
  for (let i = 0; i < 100; i++) {
    if (await fetch('http://127.0.0.1:4100/health/ready').then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('API did not start');
}
const stopApi = () => new Promise<void>((resolve) => { api.once('exit', () => resolve()); api.kill(); });

await startApi();
await fetch('http://127.0.0.1:4100/api/v1/auth/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ email: 'owner@example.test', password: 'e2e-owner-password', fullName: 'E2E Owner' }),
});
run('--import', 'tsx', 'scripts/create-owner.ts', 'owner@example.test');

const control = createServer((req, res) => {
  const done = (status: number) => res.writeHead(status).end();
  if (req.url === '/restart' && req.method === 'POST') void stopApi().then(startApi).then(() => done(200), () => done(500));
  else done(200);
}).listen(4101, '127.0.0.1');

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { control.close(); void stopApi().then(() => pg.stop()).then(() => process.exit(0)); });
