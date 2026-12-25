// Runs the local development database until interrupted: npm run db:dev
import { startPostgres, pgUrl } from './pg.ts';

const port = 54329;
const pg = await startPostgres('.pgdata', port);
const client = pg.getPgClient();
await client.connect();
const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = 'leeduh'");
if (!rowCount) await client.query('CREATE DATABASE leeduh');
await client.end();
console.log(`Development database ready: ${pgUrl(port, 'leeduh')}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void pg.stop().then(() => process.exit(0)));
setInterval(() => undefined, 1 << 30);
