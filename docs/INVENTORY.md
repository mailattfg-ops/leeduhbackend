# Inventory

One warehouse. Each size has three numbers:

| Number | Meaning |
|---|---|
| `onHand` | Units physically in the warehouse |
| `reserved` | Held for order requests waiting for an answer |
| `allocated` | Held for confirmed orders |

Available to buy = onHand − reserved − allocated. The database refuses any change that would make it negative.

| Event | reserved | allocated | onHand |
|---|---|---|---|
| Customer sends an order request | + | | |
| Staff confirm it | − | + | |
| Request expires, or order is cancelled | − or | − | |
| Paid order is shipped | | − | − |
| Whole parcel comes back, or inspected return units go back on sale | | | + |

- Requests hold stock for 48 hours by default (Admin → Settings, 1 to 168 hours).
- When several people order the last unit at the same moment, exactly one succeeds. A test covers this.
- No more units can go back than were shipped, even across several returns.
- Each size has its own warning level. When available stock falls to it, the store's contact address gets one email, and another only after the size was restocked and falls again.
- Staff adjustments need a type (received, recount, damaged, other) and a reason and appear in the stock history with the person's name. They cannot cut into held stock.
- Imported products have zero stock because the original site had no stock figures.
