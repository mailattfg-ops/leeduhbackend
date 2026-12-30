// Saves the whole database in one encrypted file. It only reads the database.
//   BACKUP_PASSPHRASE='…' npm run backup -- [folder, default backups]
// The file holds customer data. Keep it, and the passphrase, in two different safe places.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { readBackup, seal } from './backup-file.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const client = new Client({ connectionString: process.env['DIRECT_URL'] || process.env['DATABASE_URL'] });
await client.connect();
const backup = await readBackup(client);
await client.end();
const file = seal(backup, process.env['BACKUP_PASSPHRASE'] ?? '');
const folder = process.argv[2] ?? 'backups';
mkdirSync(folder, { recursive: true });
const path = join(folder, `leeduh-${backup.createdAt.slice(0, 16).replaceAll(':', '')}.backup`);
writeFileSync(path, file, { flag: 'wx', mode: 0o600 });
console.log(`${path}: ${backup.tables.length} tables, ${backup.tables.reduce((n, t) => n + t.rows.length, 0)} rows, ${Math.ceil(file.length / 1024)} kB`);
