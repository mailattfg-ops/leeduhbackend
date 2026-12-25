# LEEDUH backend

Before starting any task, read CLAUDE.md, PROGRESS.md and the relevant documentation. Inspect the actual implementation before modifying it.

Express 5 + TypeScript (strict) + Prisma 7 + PostgreSQL. One vendor, one warehouse, UAE delivery only, AED, Asia/Dubai. The storefront lives in a separate repository and talks to this one only through `openapi.json`.

## Commands
| Task | Command |
|---|---|
| Local database (port 54329, keep it running) | `npm run db:dev` |
| API with reload (port 4000) | `npm run dev` |
| Check everything | `npm run typecheck && npm run lint && npm test` |
| One test file | `npx vitest run tests/orders.test.ts` |
| New migration | edit `prisma/schema.prisma`, add a folder in `prisma/migrations`, then `npm run db:migrate && npm run db:generate` |
| After any route or schema change | `npm run openapi`, then copy `openapi.json` to the frontend and run `npm run api:types` there |

## Rules that must hold
- **No payments.** No provider, SDK, webhook, card field, cash on delivery or "mark as paid". Nothing may set `financialStatus` to PAID until the owner approves Phase 19.
- **Unpaid orders never ship.** The service and a database CHECK both enforce it. Keep both.
- Money is integer fils. All totals come from `calculateTotals` in `src/modules/orders/pricing.ts`. Never trust a price from the browser.
- Stock changes only through `inventory.service.ts`, `order.service.ts` and `fulfilment.service.ts`, inside a transaction, with a StockMovement row where units change.
- Unknown is not zero: missing delivery rates mean "unavailable", missing VAT status means "no VAT claim".
- Every `/admin` route needs `requirePermission`. Never read a role from the request.
- Another customer's order answers 404, not 403.
- Every new table needs row level security (a test fails otherwise). New routes must be added to `src/openapi/document.ts` (a test fails otherwise).
- Record staff changes with `audit()`. Never put passwords, tokens or keys in logs, audit rows or errors.
- Do not write to Supabase's own `auth` tables.
- Never invent business facts (VAT number, rates, policies, stock). Leave them empty and configurable.
- Excluded: loyalty points, referrals, gift wrapping, gift messages, engraving.
- Do not weaken, skip or delete a failing test to make it pass.

## Where things are
`src/modules/<area>` holds routes (`*.routes.ts`), rules (`*.service.ts`) and admin routes (`admin/*.admin.ts`). `src/common` holds helpers. Tests run against a real throwaway PostgreSQL started by `tests/global-setup.ts`.

Update PROGRESS.md and CHANGELOG.md with every finished change.
