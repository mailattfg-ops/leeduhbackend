# Changelog

## Unreleased
### Added
- Express API with sessions, eight staff roles and an audit log.
- Catalogue import from the original site: 14 products with prices, sizes and photos, stock set to zero.
- Stock ledger, reservations and expiry of unanswered order requests.
- Bag, wishlist, coupons, offers, sets, checkout, order requests, cancellations, returns and refund requests.
- Fulfilment for paid orders, order PDFs and tax invoices (unused until payment and VAT are set up).
- Email queue, abandoned-bag and refill reminders, media library, reviews, content pages, reports, CSV exports.
- OpenAPI contract, CI workflow and Render blueprint.
- Two-step sign-in for staff, required in production. An owner can reset it; `npm run staff:reset-mfa` does it from the server.
- Returns by item and quantity, with customer photos, return tracking, inspection and partial restocking. Refund decisions with an amount, and a draft credit note.
- Free-delivery coupons, highest discount, coupons limited to products or categories; sets with a photo and dates.
- Minimum order and delivery note per emirate; editable courier details.
- Bestseller and new-arrival labels, photo and weight per size, stock warning level per size, bulk product changes, reasons for stock changes.
- Homepage banners and section order, store name and logo, search-engine texts, order and invoice number prefixes, return period.
- Reports for statuses, requests, coupons and sign-ups, with filters and a CSV file each. A fuller dashboard.
- Emails to staff for new messages, requests and low stock.
- A sitemap with both languages.
- Order summary, packing slip, tax invoice and credit note draft in Arabic.
- VAT treatment per product: standard-rated, zero-rated or exempt.
- Sample sets: the customer picks a number of items from a list.
- Restore of a catalogue copy, with a comparison first (`POST /admin/backup/catalogue`).
- `npm run backup` and `npm run backup:restore`: the whole database in one encrypted file.
### Changed
- Cost prices are sent only to staff who may edit products.
- The preview page for social apps (`GET /share`) was removed; the website prints complete pages now.
- Bag reminders are now off until the business switches them on.
- Request states: OPEN became REQUESTED, and UNDER_REVIEW, RECEIVED, INSPECTED and COMPLETED were added.
- Staff cannot use Google sign-in.
### Fixed
- Successful sign-in steps used up the limit of 10 per 15 minutes, which could lock out a new owner during setup. Only failed attempts count now; registration and password-reset requests have their own limit.
- A temporary sign-in limit at Supabase was shown to customers as a wrong password.
