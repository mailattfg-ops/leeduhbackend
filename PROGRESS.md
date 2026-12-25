# Project Progress

## Current Status
- **Repository:** leeduh-backend
- **Current phase:** 18, deployment readiness
- **Current module:** Waiting for live accounts
- **Last updated:** 2026-12-25
- **Current status:** Everything that can be built without live accounts is built and tested locally. Pushed to GitHub; not deployed.
- **Current blockers:** Supabase, Google and Resend credentials; hosting accounts; the business facts under External Configuration Required
- **Next task:** Create the staging Supabase project and test `AUTH_DRIVER=supabase` (docs/AUTHENTICATION.md)

## Development Checklist
- [x] Phase 0: audit of the original site
- [x] Phase 1: backend foundation
- [-] Phase 2: database and migrations done; live Supabase project missing
- [x] Phase 3: frontend foundation (frontend repository)
- [-] Phase 4: sign-in, sessions and roles done and tested with the local driver; Supabase and Google untested live; staff two-step sign-in missing
- [x] Phase 5: catalogue
- [x] Phase 6: inventory
- [x] Phase 7: customer experience
- [x] Phase 8: checkout and order requests
- [x] Phase 9: admin
- [x] Phase 10: shipping and documents (shipping reachable only for paid orders)
- [-] Phase 11: email queue and templates done; no email has been sent through Resend
- [x] Phase 12: the six reported bugs, each with a regression test
- [x] Phase 13: coupons, offers, sets
- [-] Phase 14: English and Arabic done; Arabic needs a native reader, product descriptions have no Arabic
- [-] Phase 15: reports, consent, sitemap and structured data done; pages are not pre-rendered
- [-] Phase 16: scent finder and refill reminders done; sample sets have no feature of their own (staff can sell them as a set)
- [-] Phase 17: automated tests pass; no load test, outside security test or full accessibility review
- [-] Phase 18: CI passes on GitHub; hosting files written, never run on Render or Vercel
- [!] Phase 19: payments, deferred by the owner

## Completed Features
Accounts and roles, products, stock, bag, wishlist, coupons, offers, sets, order requests, customer requests, fulfilment, PDFs, reviews, refill reminders, newsletter, contact messages, media library, content pages, store settings, reports, CSV exports, audit log, email queue, OpenAPI contract.

## Current Implementation
See docs/ARCHITECTURE.md. Every route is listed in docs/API.md.

## Pending Features
- Two-step sign-in for staff
- Shared rate-limit store (only needed for more than one server)
- Full erasure of a customer's data, once the retention rule is decided

## Cross-Repository Dependencies
`openapi.json` is copied to the frontend, which generates its types from it. The frontend's browser tests run this API with `npm run e2e:server`.

## Deferred Payment Integration
Not started, by decision. Nothing can mark an order as paid. See docs/PAYMENTS.md.

## Excluded Features
Loyalty points, referrals, gift wrapping, gift messages, engraving. Possible later: monetary gift cards, refill subscriptions, other currencies, delivery outside the UAE.

## Known Bugs
None known.

## Security Issues
- Staff sign-in has no second step yet.
- `npm audit` reports 4 high findings, all inside the Prisma command-line tool (see Technical Debt).

## Technical Debt
- Prisma 7's command-line tool depends on `effect` and `mysql2` versions with known flaws. The running API uses neither. The fix is Prisma 8, a breaking upgrade.
- `pg` prints a deprecation warning from Prisma's relation loading inside transactions. It must be resolved before moving to pg 9.
- Rate limits are kept in memory.

## Database Changes
- `20261225000000_init`
- `20261225120000_commerce`: promotions, reviews, requests, shipments, invoices, pages, reminders

## API Changes
First version, `/api/v1`.

## Test Results
2026-12-25, Windows 11, Node 26.13.1: 9 files, 61 tests passed. Type check and lint clean. The production build starts and answers, and refuses the local sign-in and storage drivers.

2026-12-25, GitHub Actions (Linux, Node 24), commit c0a819c: build, type check, lint and tests passed. The non-blocking `audit` job fails on the known Prisma findings (see Technical Debt).

## Recent Changes
See CHANGELOG.md.

## External Configuration Required
**Accounts:** Supabase (staging and production), Google OAuth client, Resend with a verified domain, API host, Vercel.

**Business facts, all left empty or switched off:**
- VAT registration, TRN, legal name, and whether prices include VAT
- Delivery charges per emirate, free-delivery amount, courier
- Phone, email, address and social links
- Cancellation, return, privacy and terms texts; return period
- Real stock for each size
- How long requests may hold stock (48 hours assumed)
- Permission to accept unpaid order requests in production

## Next Development Steps
1. Staging Supabase: test registration, confirmation, reset, Google, uploads.
2. Enter the business facts in the admin.
3. Verify the sending domain and send test emails to staff only.
4. Deploy staging, run the checks in docs/DEPLOYMENT.md, and rehearse a restore.
