# API

Base path `/api/v1`. The full contract, with every body and response, is [`openapi.json`](../openapi.json). It is generated from the same validation rules the server runs, and tests fail if it is out of date or misses a route. Open it in any OpenAPI viewer.

## Conventions
- Success: `{ "success": true, "data": … }`. Lists add `pagination`.
- Failure: `{ "success": false, "error": { "code", "message", … } }`. Use `code` in programs, not `message`.
- Sign-in uses an HttpOnly cookie. Writes must come from an allowed website origin.
- Amounts are integer fils.
- `POST /orders` needs an `Idempotency-Key` header (UUID) and the `quoteHash` from the last bag response. If a price changed since, the answer is 409 `QUOTE_CHANGED`.
- `/health/live` and `/health/ready` sit outside the base path.

## Routes
| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Create an account |
| POST | `/auth/login` | Sign in and start a cookie session |
| GET | `/auth/google` | Redirect to Google sign-in |
| GET | `/auth/google/callback` | Finish Google sign-in |
| POST | `/auth/logout` | End the session |
| GET | `/auth/me` | The signed-in user, or null |
| POST | `/auth/confirm` | Confirm an email address |
| POST | `/auth/forgot-password` | Send a reset link |
| POST | `/auth/reset-password` | Set a new password from a reset link |
| POST | `/auth/change-password` | Change password and end other sessions |
| POST | `/auth/mfa/enrol` | Start two-step sign-in |
| POST | `/auth/mfa/activate` | Finish two-step sign-in with a first code |
| PATCH | `/account` | Update the profile |
| POST | `/account/deactivate` | Close the account |
| GET | `/account/addresses` | Saved addresses |
| POST | `/account/addresses` | Add an address |
| PUT | `/account/addresses/{id}` | Replace an address |
| DELETE | `/account/addresses/{id}` | Remove an address |
| GET | `/account/orders` | Order history |
| GET | `/account/reminders` | Refill reminders |
| PUT | `/account/reminders/{variantId}` | Set a refill reminder |
| PATCH | `/account/reminders/{id}` | Pause or resume a reminder |
| DELETE | `/account/reminders/{id}` | Remove a refill reminder |
| GET | `/products` | Search and list products |
| GET | `/products/{slug}` | One product |
| GET | `/products/{id}/reviews` | Approved reviews |
| GET | `/products/{id}/reviews/mine` | My review and whether I may write one |
| PUT | `/products/{id}/reviews/mine` | Write or edit my review |
| POST | `/products/{id}/reviews/mine/photos` | Add a photo to my review |
| DELETE | `/products/{id}/reviews/mine/photos` | Remove the photos of my review |
| GET | `/photos/{id}` | A customer photo; 404 unless it is approved, yours, or you handle it |
| GET | `/categories` | Categories |
| GET | `/collections` | Collections |
| GET | `/settings` | Public store settings |
| GET | `/pages` | Published content pages |
| GET | `/pages/{slug}` | One content page |
| GET | `/bundles` | Sets on sale |
| POST | `/bundles/{id}/add` | Add a set to the bag; for a set with a choice, name the picked items |
| GET | `/sitemap.xml` | Sitemap |
| GET | `/robots.txt` | Robots file |
| GET | `/cart` | The bag, priced for an emirate and method |
| POST | `/cart/items` | Add to the bag |
| PUT | `/cart/items/{variantId}` | Set a quantity |
| DELETE | `/cart/items/{variantId}` | Remove from the bag |
| POST | `/cart/items/{variantId}/swap` | Change the size and keep the quantity |
| PUT | `/cart/coupon` | Apply a coupon |
| DELETE | `/cart/coupon` | Remove the coupon |
| GET | `/wishlist` | Saved products |
| PUT | `/wishlist/{productId}` | Save a product |
| DELETE | `/wishlist/{productId}` | Unsave a product |
| POST | `/orders` | Submit an unpaid order request. Needs an Idempotency-Key header (UUID). |
| GET | `/orders/{reference}` | My order; 404 for anyone else |
| POST | `/orders/{reference}/requests` | Ask for a cancellation, return or refund |
| PUT | `/orders/{reference}/requests/{id}/tracking` | Tracking number of an approved return |
| POST | `/orders/{reference}/requests/{id}/photos` | Add a photo to an open return request |
| POST | `/orders/{reference}/reorder` | Put the same items back in the bag |
| POST | `/subscribers` | Join the newsletter |
| POST | `/subscribers/unsubscribe` | Leave the newsletter |
| POST | `/contact` | Send a message |
| GET | `/admin/dashboard` | Counts the person may see |
| GET | `/admin/products` | All products |
| POST | `/admin/products` | Create a draft |
| POST | `/admin/products/bulk` | Change status or labels of many products |
| PATCH | `/admin/products/{id}` | Edit a product |
| POST | `/admin/products/{id}/variants` | Add a size |
| PUT | `/admin/products/{id}/placement` | Set category, collections and photos |
| PATCH | `/admin/variants/{id}` | Edit a size |
| POST | `/admin/variants/{id}/stock-adjustments` | Add or remove stock |
| PUT | `/admin/variants/{id}/threshold` | Set the low-stock warning level |
| GET | `/admin/variants/{id}/stock-movements` | Stock history |
| GET | `/admin/categories` | All categories |
| POST | `/admin/categories` | Create a category |
| PUT | `/admin/categories/{id}` | Edit a category |
| DELETE | `/admin/categories/{id}` | Delete an empty category |
| GET | `/admin/collections` | All collections |
| POST | `/admin/collections` | Create a collection |
| PUT | `/admin/collections/{id}` | Edit a collection |
| DELETE | `/admin/collections/{id}` | Delete a collection |
| GET | `/admin/media` | Media library |
| POST | `/admin/media` | Upload an image |
| PATCH | `/admin/media/{id}` | Edit alt text |
| DELETE | `/admin/media/{id}` | Delete an unused image |
| GET | `/admin/orders` | All orders |
| GET | `/admin/orders/{id}` | One order with history |
| PATCH | `/admin/orders/{id}` | Internal note |
| POST | `/admin/orders/{id}/status` | Change order status |
| POST | `/admin/orders/{id}/fulfilment` | Pick, pack, ship, deliver or return a paid order |
| PUT | `/admin/orders/{id}/shipment` | Correct courier and tracking details |
| GET | `/admin/orders/{id}/documents/{kind}` | Summary, packing slip or tax invoice |
| GET | `/admin/requests` | Cancellation, return and refund requests |
| GET | `/admin/requests/{id}/credit-note` | Draft credit note for an approved refund |
| POST | `/admin/requests/{id}/resolve` | Move a request to its next step |
| GET | `/admin/customers` | Customers |
| GET | `/admin/customers/export` | Customers as CSV |
| GET | `/admin/customers/{id}` | One customer |
| POST | `/admin/customers/{id}/access` | Close or reopen an account |
| GET | `/admin/messages` | Contact messages |
| PATCH | `/admin/messages/{id}` | Mark a message read or answered |
| GET | `/admin/staff` | Staff and roles |
| PUT | `/admin/staff` | Set roles for a registered person |
| DELETE | `/admin/staff/{id}/mfa` | Remove two-step sign-in for someone who lost their phone |
| GET | `/admin/coupons` | Coupons |
| POST | `/admin/coupons` | Create a coupon |
| PUT | `/admin/coupons/{id}` | Edit a coupon |
| DELETE | `/admin/coupons/{id}` | Delete an unused coupon |
| GET | `/admin/offers` | Offers |
| POST | `/admin/offers` | Create an offer |
| PUT | `/admin/offers/{id}` | Edit an offer |
| DELETE | `/admin/offers/{id}` | Delete an offer |
| GET | `/admin/bundles` | Sets |
| POST | `/admin/bundles` | Create a set |
| PUT | `/admin/bundles/{id}` | Edit a set |
| DELETE | `/admin/bundles/{id}` | Delete a set |
| GET | `/admin/reviews` | Reviews |
| PATCH | `/admin/reviews/{id}` | Moderate or answer a review |
| GET | `/admin/subscribers` | Newsletter subscribers |
| GET | `/admin/subscribers/export` | Subscribers as CSV |
| GET | `/admin/pages` | Content pages, drafts included |
| PUT | `/admin/pages/{slug}` | Create or edit a page |
| GET | `/admin/settings/{key}` | One settings group |
| PUT | `/admin/settings/{key}` | Save a settings group |
| GET | `/admin/shipping-zones` | Delivery by emirate |
| PUT | `/admin/shipping-zones/{emirate}` | Save delivery for an emirate |
| GET | `/admin/reports/sales` | Orders and paid sales by Dubai day |
| GET | `/admin/audit-logs` | Who changed what |
| GET | `/admin/emails` | Email queue |
| POST | `/admin/emails/{id}/retry` | Send a failed email again |
| GET | `/admin/system` | Which services are switched on |
| GET | `/admin/backup/catalogue` | Catalogue and settings as JSON |
| POST | `/admin/backup/catalogue` | Compare a catalogue copy with the store; with ?confirm=RESTORE also put it back |
