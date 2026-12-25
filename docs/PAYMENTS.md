# Payments: deferred

Status: **not implemented, by decision of the owner.** No provider has been chosen. There is no payment SDK, key, webhook, card form, cash on delivery, payment link, refund execution or manual "mark as paid".

What exists: an order has a `financialStatus` that starts unpaid. No API route changes it. Tests confirm that nobody, including the owner, can mark an order paid, process it or ship it.

## Before work can start (Phase 19)
1. Business registration and a merchant account.
2. VAT status, and whether prices include VAT.
3. The provider, chosen by the owner.
4. Refund and cancellation rules.

## Where it will connect
- Create the payment only for a CONFIRMED order, using the stored total.
- Set PAID only from a webhook with a verified signature, once per event id, in one transaction with the status history.
- Never trust the browser's return page as proof of payment.
- A refund starts from an approved refund request and is recorded only after the provider confirms it.
