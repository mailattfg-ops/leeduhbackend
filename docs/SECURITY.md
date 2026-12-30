# Security

## In place
| Risk | Protection |
|---|---|
| Stolen or fixed sessions | Random token in an HttpOnly, Secure (production), SameSite=Lax cookie. Only its SHA-256 hash is stored. A new token is issued at every sign-in. Customers 30 days, staff 12 hours. |
| Requests forged from other sites | Every write must carry an allowed `Origin` |
| Password guessing | 10 failed attempts per 15 minutes per address, and the same answer for a wrong email or password |
| Stolen staff password | Staff also need a code from an authenticator app. Production cannot switch this off. |
| Customer photos | Kept in a private bucket. Return photos open only for their customer and staff; review photos become public when staff approve the review. |
| Finding out who has an account | Registration and reset answer the same for known and unknown emails |
| Reading other people's data | Ownership is checked in the query; others get 404 |
| Self-made administrators | Roles are read only from the database. Only an owner changes them, and the last owner cannot be removed. |
| Price tampering | Browser prices are ignored; the server recalculates |
| Malicious uploads | Images are decoded and re-encoded to WebP, which also strips metadata |
| Spreadsheet formulas in exports | Neutralised in CSV files |
| Cost prices | Never in public answers. In the admin only roles that may edit products receive them. |
| Backup files | Encrypted with AES-256-GCM; the passphrase is never stored. Catalogue copies hold no customers. |
| Direct database access with public keys | Row level security on all tables, no policies |
| Secrets in logs | Cookies, authorization headers, passwords and tokens are redacted |
| Unsafe configuration | The server refuses to start and names the setting, never its value |

## Staff access
| Role | Can |
|---|---|
| OWNER | Everything, including staff roles |
| ADMIN | Everything except staff roles |
| PRODUCT_MANAGER | Edit products, see stock |
| INVENTORY_MANAGER | See products, change stock |
| ORDER_MANAGER | Handle orders; see products, stock and customers |
| CUSTOMER_SUPPORT | See orders and customers, answer messages |
| MARKETING_MANAGER | Coupons, offers, sets, reviews, pages; see products |
| REPORT_VIEWER | Reports |

The source is `src/modules/auth/permissions.ts`. Tests call every admin route as a guest and as a customer and expect a refusal.

## Not in place yet
- Two-step sign-in was set up once on staging Supabase. Repeat the check on production, including a reset.
- Rate limits are kept in memory, so each server instance counts separately. Move them to a shared store before running more than one.
- No outside security test has been done.
- Privacy: a customer can close an account, which blocks access. Full erasure and the retention period need a decision from the business and its legal adviser.

## If a secret leaks
Replace it at the provider, update the host's environment, redeploy, then delete all rows in `Session` if the database or session data was exposed (this signs everyone out).
