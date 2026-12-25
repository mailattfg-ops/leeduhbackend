# Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Two repositories; the API owns `openapi.json` | Required by the brief. The frontend generates its types from a copy. |
| 2 | Sessions live in this API; Supabase only checks identity | Tokens stay out of browser storage and access can be ended at once |
| 3 | The website forwards `/api` to the API | The cookie stays first-party, and Safari blocks third-party cookies |
| 4 | Money in integer fils | No rounding errors |
| 5 | Orders are "requests" until payment exists | Honest wording, and a database rule stops unpaid shipping |
| 6 | Stock hold of 48 hours, adjustable | Assumption; the business should confirm |
| 7 | `…En` / `…Ar` columns instead of translation tables | Exactly two languages, simpler queries |
| 8 | Email queue in PostgreSQL | No extra service to pay for or run |
| 9 | Original prices kept; the AED 55, 99 and 110 offers dropped | They contradict AED 280 for one 30 ml bottle. Staff can create real offers. |
| 10 | "Best seller" badges and ratings dropped | They came from invented sales figures |
| 11 | Coffret line not imported | It is tied to engraving, which is excluded |
| 12 | Prisma stays on version 7 | Moving to 8 is a breaking change. See Technical Debt in PROGRESS.md. |
| 13 | Staff two-step sign-in is checked at each sign-in and nothing half-signed-in is stored | Fewer states that can go wrong |
| 14 | A credit note is a draft PDF without a number | A numbered one is a tax document and needs a real refund |
| 15 | One VAT rate for all goods, plus a switch for delivery | **Simpler than the brief.** No goods with another rate are known. |
| 16 | Bag reminders are off by default | They are marketing messages and need the business's approval |
| 17 | Courier details are typed in; no courier connection | No courier has been chosen |
| 18 | Social apps get a small page made by the API | Link previews work without server rendering. The page has the same title, text and image that visitors see. |
