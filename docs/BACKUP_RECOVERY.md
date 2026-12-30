# Backup and recovery

**Rehearsed on 30 December 2026 on local databases only:** a backup was restored into an empty database and every row compared. Rehearse once more with a second Supabase project before launch.

## What Supabase provides
| Plan | Automatic backups |
|---|---|
| Free | None |
| Pro | Daily, kept 7 days |
| Team | Daily, kept 14 days |

Point-in-time recovery is a paid addition. Database backups do **not** include uploaded photos. ([Source](https://supabase.com/docs/guides/platform/backups), checked 25 December 2026.)

Recommendation: use Pro for production, plus the weekly copy below kept outside Supabase.

## Weekly copy
Choose a passphrase of at least 16 characters and store it away from the files. Without it a backup cannot be opened by anyone.

```bash
BACKUP_PASSPHRASE='…' npm run backup
```
This reads the database in `.env` and writes one encrypted file to `backups/`. It changes nothing in the database. The file holds customer data: keep it in a safe place outside this computer and delete old ones on a schedule.

**Not in the file:**
- Uploaded photos. Download the `media` and `customer-photos` buckets too.
- Sign-in accounts and passwords, which Supabase keeps itself. Only Supabase's own backups (Pro) hold them. In a new project nobody, staff included, can sign in with an old account, and registering again with the same email fails, because the restored profile has another account id. **Before launch, use a plan with Supabase's own backups.** A script that recreates the accounts with their old ids is not built.

## Restore everything
1. Set `ORDER_REQUESTS_ENABLED=false` so no new orders arrive.
2. If the Supabase project still exists, prefer Supabase's own restore, because it brings the sign-in accounts back too.
3. Otherwise create a **new** project. The script refuses a database that holds any data, so it cannot overwrite the live one.
4. Create the tables, with the code version that made the backup. Set both addresses, or the ones in `.env` are used:
   ```bash
   DATABASE_URL='new address' DIRECT_URL='new address' npm run db:migrate
   ```
5. Restore. The script compares every row and saves nothing if one differs:
   ```bash
   RESTORE_DATABASE_URL='new address' BACKUP_PASSPHRASE='…' npm run backup:restore -- backups/leeduh-….backup
   ```
6. Upload the photos to buckets with the same names.
7. Point the API at the new project, check `/health/ready` and open a few recent orders.
8. Review orders placed after the backup using the email records, then turn ordering back on.

In PowerShell, set each value first, for example `$env:BACKUP_PASSPHRASE = '…'`, then run the command.

## Undo mistakes in products or settings
Admin → Backup & system offers a copy of the catalogue and settings, without customers or orders. The same page puts it back: it first shows what would change, then asks you to type RESTORE. It never deletes anything, and leaves the stock of existing sizes as it is. Only roles that may change settings can use it.
