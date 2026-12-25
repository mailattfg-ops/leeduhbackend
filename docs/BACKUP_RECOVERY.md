# Backup and recovery

**The restore steps have not been rehearsed**, because there is no live project yet. Rehearse on staging before launch.

## What Supabase provides
| Plan | Automatic backups |
|---|---|
| Free | None |
| Pro | Daily, kept 7 days |
| Team | Daily, kept 14 days |

Point-in-time recovery is a paid addition. Database backups do **not** include uploaded photos. ([Source](https://supabase.com/docs/guides/platform/backups), checked 25 December 2026.)

Recommendation: use Pro for production, plus the weekly copy below kept outside Supabase.

## Weekly copy
```bash
supabase db dump --db-url "$DIRECT_URL" -f schema.sql
supabase db dump --db-url "$DIRECT_URL" --data-only -f data.sql
```
Download the `media` bucket too. These files contain customer data: encrypt them, limit access, and delete them on a schedule.

Admin → Backup and recovery offers a download of the catalogue and settings. It contains no customers or orders and is not a full backup.

## Restore
1. Set `ORDER_REQUESTS_ENABLED=false` so no new orders arrive.
2. Restore into a **new** project, never over the damaged one.
3. Compare the number of orders, customers and products, and open a few recent orders.
4. Upload the photos.
5. Point the API at the new project, run `npm run db:migrate`, and check `/health/ready`.
6. Review orders placed after the backup using the email records, then turn ordering back on.
