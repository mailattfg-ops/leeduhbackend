import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';

/**
 * Stops a server left over from a killed run of the same disposable cluster. Windows does not stop
 * Postgres with its parent, and the leftover would hold the port. Only affects this data directory.
 */
export async function stopLeftover(databaseDir: string) {
  if (!existsSync(`${databaseDir}/postmaster.pid`)) return;
  const os = process.platform === 'win32' ? 'windows' : process.platform;
  const { pg_ctl } = (await import(`@embedded-postgres/${os}-${process.arch}`)) as { pg_ctl: string };
  spawnSync(pg_ctl, ['stop', '-D', databaseDir, '-m', 'fast', '-w', '-t', '10'], { stdio: 'ignore' });
}

/** Local PostgreSQL 17 (same major version as Supabase) with no Docker or system install. */
export async function startPostgres(databaseDir: string, port: number) {
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'postgres',
    password: 'postgres',
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'max_connections=200'],
    onLog: (m) => process.env.PG_LOG && console.log(String(m)),
    onError: (e) => e && console.error(String(e)),
  });
  if (!existsSync(`${databaseDir}/PG_VERSION`)) await pg.initialise();
  await pg.start().catch((e: unknown) => {
    throw new Error(`Postgres did not start on port ${port}. A postgres process left from a killed run may still hold it; rerun with PG_LOG=1 for details.`, { cause: e });
  });
  return pg;
}

export const pgUrl = (port: number, database: string) => `postgresql://postgres:postgres@127.0.0.1:${port}/${database}`;
