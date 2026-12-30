# Database

PostgreSQL through Prisma. The schema is `prisma/schema.prisma`; migrations are plain SQL in `prisma/migrations`.

```mermaid
erDiagram
  UserProfile ||--o{ UserRole : has
  UserProfile ||--o{ Session : has
  UserProfile ||--o{ Address : saves
  UserProfile |o--o{ Shopper : "bag of"
  UserProfile |o--o{ Order : places
  UserProfile ||--o{ Review : writes
  UserProfile ||--o{ RefillReminder : sets
  Category ||--o{ Product : groups
  Product ||--o{ ProductCollection : in
  Collection ||--o{ ProductCollection : contains
  Product ||--o{ ProductVariant : "sold as"
  Product ||--o{ ProductImage : shows
  Media ||--o{ ProductImage : "used as"
  Product ||--o{ Review : receives
  ProductVariant ||--|| Inventory : counts
  ProductVariant ||--o{ StockMovement : history
  ProductVariant ||--o{ StockReservation : held
  ProductVariant ||--o{ RefillReminder : "reminded about"
  Shopper ||--o{ CartItem : holds
  Shopper ||--o{ WishlistItem : saves
  Coupon |o--o{ Shopper : "applied to"
  ProductVariant ||--o{ CartItem : in
  Product ||--o{ WishlistItem : in
  Order ||--|{ OrderItem : contains
  ProductVariant ||--o{ OrderItem : "copied from"
  Order ||--o{ OrderStatusHistory : logs
  Order ||--o{ StockReservation : reserves
  Order ||--o{ CouponRedemption : uses
  Coupon ||--o{ CouponRedemption : counted
  Order ||--o{ CustomerRequest : about
  CustomerRequest ||--o{ CustomerRequestItem : "asks about"
  OrderItem ||--o{ CustomerRequestItem : in
  CustomerRequest ||--o{ Photo : shows
  Review ||--o{ Photo : shows
  Order ||--o| Shipment : ships
  Order ||--o| Invoice : billed
  Bundle ||--|{ BundleItem : contains
  ProductVariant ||--o{ BundleItem : in
```

Tables without relations: `ShippingZone`, `StoreSetting`, `ContentPage`, `Offer` (points to a product, category or everything by scope), `NotificationJob`, `AuditLog`, `Subscriber`, `ContactMessage`.

## Conventions
- Money is integer fils (AED 1 = 100). Times are UTC; reports group by Asia/Dubai days.
- Bilingual text uses `…En` and `…Ar` columns. An empty Arabic value falls back to English.
- Order lines copy the name, size and price at the time of ordering, so later edits never change old orders. They also copy the VAT treatment and their share of the discount.

## Rules the database itself enforces
- Stock held for orders can never exceed stock on hand.
- An unpaid order cannot leave the UNFULFILLED state.
- A "was" price must be higher than the current price.
- One order per bag and idempotency key.
- Row level security is on for every table with no policies. The public Supabase keys can read nothing; only this API can, through its database user.

## Migrations
`npm run db:migrate` applies pending migrations and never resets data. Use `DIRECT_URL` (Supabase session mode or direct connection, port 5432). Prefer adding columns first and removing old ones in a later release, so a rollback of the code still works.
