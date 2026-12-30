# Project Progress

## Current Status
- **Repository:** leeduh-backend
- **Current phase:** 18, deployment readiness
- **Current module:** Waiting for live accounts
- **Last updated:** 2026-12-30
- **Current status:** Everything that can be built without live accounts and business decisions is built and tested locally. Not deployed.

An earlier version of this file marked phases 5 to 16 as done although parts of the brief were missing. They were checked against the code and completed on 2026-12-25; see CHANGELOG.md.

- **Current blockers:** Supabase, Google and Resend credentials; hosting accounts; the business facts under External Configuration Required
- **Next task:** Connect an email service and a domain on staging, then test password reset

## Development Checklist
- [x] Phase 0: audit of the original site
- [x] Phase 1: backend foundation
- [-] Phase 2: database and migrations done; a staging Supabase project has the tables and the 14 products; no production project yet
- [x] Phase 3: frontend foundation (frontend repository)
- [-] Phase 4: sign-in, sessions, roles and staff two-step sign-in done and tested with the local driver; sign-in and two-step setup also confirmed on staging Supabase; password reset and Google untested live
- [x] Phase 5: catalogue
- [x] Phase 6: inventory
- [x] Phase 7: customer experience
- [x] Phase 8: checkout and order requests
- [x] Phase 9: admin
- [x] Phase 10: shipping and documents (shipping reachable only for paid orders; no courier connection, because none is chosen)
- [-] Phase 11: email queue and templates done; no email has been sent through Resend
- [x] Phase 12: the six reported bugs, each with a regression test
- [x] Phase 13: coupons, offers, sets
- [-] Phase 14: English and Arabic done; Arabic needs a native reader, product descriptions have no Arabic
- [-] Phase 15: reports, consent, sitemap and structured data and link previews done; pages are printed by the website's server (frontend repository)
- [-] Phase 16: scent finder and refill reminders done; sample sets done; the finder cannot ask about strength or occasion without product data
- [-] Phase 17: automated tests, a short local load test and automatic accessibility checks pass; no outside security test or screen reader review
- [-] Phase 18: CI passes on GitHub; hosting files written, never run on Render or Vercel
- [!] Phase 19: payments, deferred by the owner

## Completed Features
Accounts and roles, products, stock, bag, wishlist, coupons, offers, sets, order requests, customer requests, fulfilment, PDFs, reviews, refill reminders, newsletter, contact messages, media library, content pages, store settings, reports, CSV exports, audit log, email queue, OpenAPI contract.

## Current Implementation
See docs/ARCHITECTURE.md. Every route is listed in docs/API.md.

## Pending Features
- Recreating Supabase sign-in accounts after a restore into a new project (docs/BACKUP_RECOVERY.md)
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
- `npm audit` reports 4 high findings, all inside the Prisma command-line tool (see Technical Debt).

## Technical Debt
- Prisma 7's command-line tool depends on `effect` and `mysql2` versions with known flaws. The running API uses neither. The fix is Prisma 8, a breaking upgrade.
- `pg` prints a deprecation warning from Prisma's relation loading inside transactions. It must be resolved before moving to pg 9.
- Rate limits are kept in memory.

## Database Changes
- `20261225000000_init`
- `20261225120000_commerce`: promotions, reviews, requests, shipments, invoices, pages, reminders
- `20261225180000_completion`: request items and states, private photos, coupon and set limits, delivery minimum and note, product labels, warning-level notices, message read state

- `20261230120000_tax_samples_documents`: VAT treatment, sample sets, Arabic invoice details. Only adds columns. Applied to staging on 2026-12-30.

## API Changes
`/api/v1`; every route is in docs/API.md. 30 December: `GET /share` removed, `POST /admin/backup/catalogue` added. Changed answers: request states, dashboard, and `/admin/reports/sales` (`csv=<table>` replaces `format=csv`). The frontend must be deployed together with this version.

## Test Results
2026-12-30, Windows 11, Node 26.13.1: 14 files, 84 tests passed. Type check and lint clean. `npm run backup` and `npm run backup:restore` were run on local throwaway databases: 105 rows came back identical, a wrong passphrase and a non-empty database were refused.

2026-12-25, Windows 11, Node 26.13.1: 13 files, 77 tests passed. Type check and lint clean.

Load, on one development computer with an almost empty shop: 9,039 requests from 40 visitors at once, no errors, 863 per second, 95% answered within 75 ms. This says nothing about the size of the live server.

The production build starts and answers, and refuses the local sign-in and storage drivers.

2026-12-25, GitHub Actions (Linux, Node 24), commit c0a819c: build, type check, lint and tests passed. The non-blocking `audit` job fails on the known Prisma findings (see Technical Debt).

2026-12-25, staging Supabase (PostgreSQL 17, Mumbai): 3 migrations applied over an encrypted connection; 14 products and 32 sizes imported with zero stock; row level security on all 40 tables, and the public key was refused on the 6 tables tried; both buckets exist; the API starts and serves the products. Registration, the confirmation email, staff two-step sign-in and a photo upload were then confirmed by the owner. Password reset, Google and customer return photos are not tested there yet.

## Recent Changes
See CHANGELOG.md.

## External Configuration Required
**Accounts:** Supabase (staging and production), Google OAuth client, Resend with a verified domain, API host, Vercel.

**Business facts, all left empty or switched off:**
- VAT registration, TRN, legal name, and whether prices include VAT
- Delivery charges per emirate, free-delivery amount, courier
- Phone, email, address and social links
- Cancellation, return, privacy and terms texts; return period (Admin → Settings → Returns)
- Whether to send bag reminders (off), and their wording
- Scent strength and occasion for each product, for the scent finder
- Real stock and cost price for each size
- VAT treatment of each product, if any is not standard-rated, and the Arabic legal name
- Which products belong in a sample set, and its price
- How long requests may hold stock (48 hours assumed)
- Permission to accept unpaid order requests in production

## Next Development Steps
1. Staging Supabase: create both buckets, switch on IP address forwarding, then test registration, confirmation, reset, two-step sign-in, Google and uploads.
2. Enter the business facts in the admin.
3. Verify the sending domain and send test emails to staff only.
4. Deploy staging, run the checks in docs/DEPLOYMENT.md, and rehearse a restore into a second Supabase project.
