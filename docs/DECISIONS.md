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
