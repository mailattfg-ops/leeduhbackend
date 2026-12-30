// The whole database as one encrypted file, without pg_dump or Docker. Used by backup.ts, restore.ts and the tests.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Client } from 'pg';

export interface Backup { version: 1; createdAt: string; migrations: string[]; sequences: Record<string, string>; tables: { name: string; rows: string[] }[] }
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const MAGIC = Buffer.from('LEEDUH1\n');

/** Every table, each after the tables it points to, so rows can be put back in this order. */
async function tablesInOrder(db: Client) {
  const { rows } = await db.query<{ name: string; needs: string[] }>(`
    SELECT c.relname AS name, coalesce(array_agg(DISTINCT p.relname::text) FILTER (WHERE p.relname IS NOT NULL AND p.oid <> c.oid), '{}') AS needs
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_constraint k ON k.conrelid = c.oid AND k.contype = 'f' LEFT JOIN pg_class p ON p.oid = k.confrelid
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations' GROUP BY c.oid, c.relname ORDER BY c.relname`);
  const order: string[] = [];
  while (order.length < rows.length) {
    const next = rows.filter((r) => !order.includes(r.name) && r.needs.every((n) => order.includes(n)));
    if (!next.length) throw new Error('Tables point to each other in a circle');
    order.push(...next.map((r) => r.name));
  }
  return order;
}
const migrationsOf = async (db: Client) => (await db.query<{ name: string }>('SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1')).rows.map((r) => r.name);
const rowsOf = async (db: Client, table: string) => (await db.query<{ row: string }>(`SELECT row_to_json(t)::text AS row FROM ${quote(table)} t`)).rows.map((r) => r.row);

/** One consistent moment: orders that arrive meanwhile are either complete or absent. Nothing is written. */
export async function readBackup(db: Client): Promise<Backup> {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    const tables = [];
    for (const name of await tablesInOrder(db)) tables.push({ name, rows: await rowsOf(db, name) });
    const { rows } = await db.query<{ name: string; last: string | null }>("SELECT sequencename AS name, last_value::text AS last FROM pg_sequences WHERE schemaname = 'public'");
    return { version: 1, createdAt: new Date().toISOString(), migrations: await migrationsOf(db), sequences: Object.fromEntries(rows.flatMap((s) => (s.last ? [[s.name, s.last]] : []))), tables };
  } finally {
    await db.query('ROLLBACK');
  }
}

const keyOf = (passphrase: string, salt: Buffer) => {
  if (passphrase.length < 16) throw new Error('BACKUP_PASSPHRASE needs at least 16 characters');
  return scryptSync(passphrase, salt, 32, { N: 2 ** 15, maxmem: 64 * 1024 * 1024 });
};
export function seal(backup: Backup, passphrase: string) {
  const [salt, iv] = [randomBytes(16), randomBytes(12)];
  const cipher = createCipheriv('aes-256-gcm', keyOf(passphrase, salt), iv);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(backup))), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}
export function open(file: Buffer, passphrase: string): Backup {
  if (!file.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a LEEDUH backup file');
  const decipher = createDecipheriv('aes-256-gcm', keyOf(passphrase, file.subarray(8, 24)), file.subarray(24, 36));
  decipher.setAuthTag(file.subarray(36, 52));
  try {
    return JSON.parse(gunzipSync(Buffer.concat([decipher.update(file.subarray(52)), decipher.final()])).toString('utf8')) as Backup;
  } catch {
    throw new Error('Wrong passphrase, or the file is damaged');
  }
}

const fingerprint = (rows: string[]) => createHash('sha256').update(rows.toSorted().join('\n')).digest('hex');

/** Fills an empty database that already has the same tables, then proves that every row is the same. Everything or nothing. */
export async function writeBackup(db: Client, backup: Backup) {
  if (JSON.stringify(await migrationsOf(db)) !== JSON.stringify(backup.migrations)) throw new Error('The new database has other migrations than the backup. Run the migrations of the version that made the backup.');
  const order = await tablesInOrder(db);
  if (order.toSorted().join() !== backup.tables.map((t) => t.name).toSorted().join()) throw new Error('The new database has other tables than the backup');
  await db.query('BEGIN');
  try {
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    for (const name of order) if ((await db.query(`SELECT 1 FROM ${quote(name)} LIMIT 1`)).rowCount) throw new Error(`The new database is not empty: ${name} has rows. Nothing was changed.`);
    const summary: Record<string, number> = {};
    for (const name of order) {
      const rows = backup.tables.find((t) => t.name === name)?.rows ?? [];
      for (let i = 0; i < rows.length; i += 1000) {
        await db.query(`INSERT INTO ${quote(name)} SELECT * FROM json_populate_recordset(NULL::${quote(name)}, $1::json)`, [`[${rows.slice(i, i + 1000).join(',')}]`]);
      }
      if (fingerprint(await rowsOf(db, name)) !== fingerprint(rows)) throw new Error(`${name} did not come back the same. Nothing was changed.`);
      summary[name] = rows.length;
    }
    for (const [name, last] of Object.entries(backup.sequences)) await db.query('SELECT setval($1::regclass, $2::bigint)', [quote(name), last]);
    await db.query('COMMIT');
    return summary;
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
}
