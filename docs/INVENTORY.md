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
| Returned order is put back in stock (once) | | | + |

- Requests hold stock for 48 hours by default (Admin → Settings, 1 to 168 hours).
- When several people order the last unit at the same moment, exactly one succeeds. A test covers this.
- Staff adjustments need a reason and appear in the stock history with the person's name. They cannot cut into held stock.
- Imported products have zero stock because the original site had no stock figures.
