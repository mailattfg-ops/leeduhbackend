# Order flow

```mermaid
stateDiagram-v2
  [*] --> REQUESTED: customer submits, stock held
  REQUESTED --> CONFIRMED: staff accept
  REQUESTED --> PENDING: staff need more information
  PENDING --> CONFIRMED
  PENDING --> CANCELLED
  PENDING --> EXPIRED
  REQUESTED --> EXPIRED: no answer in time
  REQUESTED --> CANCELLED
  CONFIRMED --> CANCELLED
  CONFIRMED --> PROCESSING: only when paid
  PROCESSING --> COMPLETED: only when delivered
```

An order carries three separate states: order (above), money (`financialStatus`) and delivery (`fulfillmentStatus`: unfulfilled → picking → packed → shipped → out for delivery → delivered → returned). **Nothing can set an order to paid today**, so orders stop at CONFIRMED until payment is approved.

## Submitting
1. The bag response contains totals and a `quoteHash`.
2. The browser sends the order with that hash and an idempotency key.
3. In one transaction the server locks the bag, recalculates everything, checks the hash, locks stock and coupon, saves the order, holds the stock and empties the bag.
4. Pressing the button twice returns the same order. A changed price returns `QUOTE_CHANGED`, and the customer reviews again.

One bag can have at most five open requests. `ORDER_REQUESTS_ENABLED=false` (the production default) turns ordering off.

## Discounts
Sets first, then the best single offer for each remaining unit, then the coupon. A coupon skips units that are already reduced unless it is marked as combinable. Its minimum is checked after automatic discounts. Use limits hold even when orders arrive together, and a use is given back if the order is cancelled or expires.

## Customer requests
Customers can ask for a cancellation, return or refund. Approving a cancellation cancels the order and frees the stock. Approving a refund records the decision only; no money moves.
