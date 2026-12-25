# LEEDUH API

Backend for the LEEDUH perfume store (Dubai): catalogue, stock, bag, order requests, admin, email, documents. Online payment is deliberately not built; customers send an unpaid order request.

## Run it locally
You need Node 24 or newer. PostgreSQL is downloaded by npm, so nothing else has to be installed.

```bash
npm ci
cp .env.example .env          # set ORDER_REQUESTS_ENABLED=true to test ordering
npm run db:dev                # leave this running, open a second terminal
npm run db:generate
npm run db:migrate
npm run import:catalogue -- --apply
npm run dev                   # http://localhost:4000/health/ready
```

Then start the frontend repository and register on the site. To make that account the owner:

```bash
npm run staff:owner -- you@example.com
```

Imported products start with zero stock and show as sold out. Add stock in Admin → Products, and delivery charges in Admin → Shipping.

## Test
```bash
npm run typecheck && npm run lint && npm test
```

## Documentation
[Progress](PROGRESS.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [API](docs/API.md) · [Security](docs/SECURITY.md) · [Sign-in](docs/AUTHENTICATION.md) · [Inventory](docs/INVENTORY.md) · [Orders](docs/ORDER_FLOW.md) · [Payments (deferred)](docs/PAYMENTS.md) · [Shipping](docs/SHIPPING.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Backup and recovery](docs/BACKUP_RECOVERY.md) · [Decisions](docs/DECISIONS.md) · [Audit of the original site](docs/ORIGINAL_AUDIT.md)
