// Puts a backup into a new, empty database. It refuses a database that holds any data, so it can never overwrite the live one.
//   1. Create the database and its tables. Set both, so the addresses in .env are not used:
//      DATABASE_URL='new address' DIRECT_URL='new address' npm run db:migrate
//   2. RESTORE_DATABASE_URL='new address' BACKUP_PASSPHRASE='…' npm run backup:restore -- backups/leeduh-….backup
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { open, writeBackup } from './backup-file.ts';

const [path, target] = [process.argv[2], process.env['RESTORE_DATABASE_URL']];
if (!path || !target) throw new Error('Give the backup file and set RESTORE_DATABASE_URL to the new, empty database');
const backup = open(readFileSync(path), process.env['BACKUP_PASSPHRASE'] ?? '');
const client = new Client({ connectionString: target });
await client.connect();
try {
  const summary = await writeBackup(client, backup);
  console.log(`Backup of ${backup.createdAt} restored and compared row by row:`);
  for (const [name, n] of Object.entries(summary)) if (n) console.log(`  ${name}: ${n}`);
} finally {
  await client.end();
}
