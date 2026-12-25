import { execFileSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';
import { pgUrl, startPostgres, stopLeftover } from '../scripts/pg.ts';

const port = 54339;

/** One reusable cluster; migrations run once into a template that each test file clones. */
export default async function setup(project: TestProject) {
  await stopLeftover('.pgdata-test');
  const pg = await startPostgres('.pgdata-test', port);
  const client = pg.getPgClient();
  await client.connect();
  const { rows } = await client.query<{ datname: string }>("SELECT datname FROM pg_database WHERE datname LIKE 'test\\_%'");
  for (const { datname } of rows) await client.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
  await client.query('CREATE DATABASE test_template');
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: pgUrl(port, 'test_template'), DIRECT_URL: '' },
    stdio: 'pipe',
  });
  await client.end();
  project.provide('pgPort', port);
  return () => pg.stop();
}

declare module 'vitest' {
  interface ProvidedContext {
    pgPort: number;
  }
}
