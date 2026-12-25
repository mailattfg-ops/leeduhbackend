# Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, same address| V[Vercel: React site]
  V -->|/api rewrite| A[Render or Railway: Express API]
  A --> P[(Supabase Postgres)]
  A --> S[Supabase Auth: checks passwords]
  A --> M[Supabase Storage: photos]
  A --> R[Resend: email]
```

The browser only ever talks to the website's own address. Vercel forwards `/api` to this service, so the session cookie is first-party.

## A request, step by step
Request log with id → Helmet headers → CORS → rate limit (600 per 5 minutes) → origin check on writes → JSON body (100 kB limit) → session lookup → route → Zod validation → service → Prisma. Errors become `{ success: false, error: { code, message } }`. Stack traces never leave the server.

## Modules
| Folder | Job |
|---|---|
| `auth` | Registration, sign-in, sessions, roles, account and addresses |
| `catalog` | Public products, categories, collections |
| `inventory` | Stock adjustments and history |
| `shopper` | Bag, wishlist and coupon for guests and customers |
| `promotions` | Offers, sets, coupons |
| `orders` | Pricing, order requests, fulfilment, customer requests |
| `notifications` | Email queue and templates |
| `documents` | PDFs |
| `media` | Upload, re-encoding and storage of photos |
| `reviews`, `content`, `marketing` | Reviews and refill reminders; pages, sets, sitemap; newsletter and contact form |
| `settings` | Typed store settings |
| `admin` | Staff routes for all of the above |

## Background work
`server.ts` runs a sweep every 60 seconds: queue reminders, send due emails, release expired stock holds. Row locks make it safe with several instances. It needs a host that does not sleep.

## Replaceable parts
Sign-in (`AUTH_DRIVER`), photos (`STORAGE_DRIVER`) and email (`EMAIL_DRIVER`) each have a local driver for development. Production refuses to start with the local sign-in or storage driver.
