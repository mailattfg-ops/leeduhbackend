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

In a sample set the customer picks a fixed number of items from a list (Admin → Sets, "Customer picks this many"). The server checks the choice again.

## VAT
Nothing is shown or charged until the business sets its VAT status. Each product is standard-rated, zero-rated or exempt, and each order line keeps that value. Discounts are spread over the lines first, so VAT is worked out only on the standard-rated share. Invoices list zero-rated and exempt goods separately.

## Customer requests
```mermaid
stateDiagram-v2
  [*] --> REQUESTED
  REQUESTED --> UNDER_REVIEW
  REQUESTED --> APPROVED
  REQUESTED --> REJECTED
  UNDER_REVIEW --> APPROVED
  UNDER_REVIEW --> REJECTED
  APPROVED --> RECEIVED: returns only
  RECEIVED --> INSPECTED: staff say how many units are good
  INSPECTED --> COMPLETED
```

- **Cancellation:** approving it cancels the order and frees the stock.
- **Return:** for delivered orders, by item and quantity, with up to three photos. The return period is empty until the business decides it (Admin → Settings → Returns).
- **Refund:** for paid orders that were cancelled or came back. Staff record an amount and can download a draft credit note. No money moves.

Return photos are private: only the customer who sent them and staff can open them.
