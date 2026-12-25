# Testing

`npm test` starts a throwaway PostgreSQL on port 54339, applies the real migrations and runs 9 files. It uses no secrets and never touches the development database.

| File | Covers |
|---|---|
| schema | Database rules and row level security |
| pricing, promotions | Totals, VAT, delivery, offers, sets, coupon limits |
| access | Sign-in, sessions, roles, ownership |
| orders | Submission, duplicates, last unit, expiry, stock, unpaid limits |
| fulfilment | Shipping, returns, invoices, requests, email queue, PDFs |
| admin, public | Staff work, newsletter, contact form |
| openapi | Contract matches the routes and real responses |

Browser tests are in the frontend repository. They start this API through `npm run e2e:server` with its own database (port 54349), and restart it to prove that data survives.

A bug fix needs a test that fails without the fix. Never run tests with a production `DATABASE_URL`.

Not covered: live Supabase, Google and Resend (no credentials), load testing, outside security testing.
