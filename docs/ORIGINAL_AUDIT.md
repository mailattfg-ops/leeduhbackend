# Audit of the original site

The original is five static pages with `app.js` (3,058 lines) and `admin.js` (899 lines). Everything is kept in the visitor's own browser. There is no server, so staff and customers never see each other's changes.

## The six reported bugs
| Bug | Cause in the original | Fix | Proof |
|---|---|---|---|
| Every admin order says "Layla Al Maktoum" | `app.js:2168` reads `profile.name`, but the profile stores `fullName`, so the demo name is always used (`admin.js:708` repeats it) | Orders store the name typed at checkout | Browser acceptance test; `orders.test.ts` |
| Profile does not save on Our Story | `story.html` names its field `profFullName` and has no `profScentFamily`; `app.js:2611` looks for the other names and stops with an error | One account page for the whole site | `bugs.spec.ts` |
| Sets Line and Fine Perfumes links | Sets Line jumps to a homepage banner, and tiles do not open a filtered list | `/sets` page and `/shop?category=fine-perfumes` | `bugs.spec.ts` |
| Social links and Locations | `index.html:474` onwards point to `#collections`; `index.html:490` sends Locations to the purifiers page | Social links appear only when set in the admin; `/locations` page | `bugs.spec.ts` |
| Fixed AED 500 free delivery | The admin setting exists, but `app.js:2037`, `2078` and the page text use 500 directly | Rates and threshold per emirate, calculated by the server | `pricing.test.ts`, acceptance test |
| Conflicting offer prices | `app.js:1836` sells three perfumes for AED 110 while one 30 ml costs AED 280 (`app.js:81`) | One price calculation; the conflicting offers are removed | `promotions.test.ts` |

## Everything else
| Area | Original (file) | Data | Security impact | Replacement: API / tables | Moving the data | Done when | Priority |
|---|---|---|---|---|---|---|---|
| Admin sign-in | One-click button, and any non-empty passcode works; the passcode is in the code (`admin.js:65-88`) | sessionStorage | Critical: anyone is an administrator | `/auth`, `/admin` / UserRole, Session | None | Non-staff refused on every admin route | Critical |
| Products | Array in `app.js`, edits saved in one browser | localStorage | High: visitors can edit prices | `/products`, `/admin/products` / Product, ProductVariant | Import script | Edit is seen by all visitors | Critical |
| Stock | None | – | Overselling | `/admin/variants` / Inventory, StockMovement | Starts at zero | Last unit sells once | Critical |
| Bag and orders | Prices kept and trusted in the browser; "Confirmed" without payment | localStorage | High | `/cart`, `/orders` / Shopper, Order, OrderItem | Demo orders not moved | Order survives a restart and duplicates are blocked | Critical |
| Customer profile | A demo person is signed in by default (`app.js:563`) | localStorage | High: no real accounts | `/account` / UserProfile, Address | Not moved | Each person sees only their own data | Critical |
| VAT claims | "Prices include 5% VAT" on every page | Fixed text | Legal risk: status unconfirmed | `/admin/settings/tax` / StoreSetting | Not moved | No VAT claim until set up | High |
| Contact details | Phone, email and address in `app.js:380-391` | Fixed text | Unconfirmed information | `/settings` / StoreSetting | Not moved; needs confirmation | Hidden until entered | High |
| Newsletter | Saved in the visitor's browser | localStorage | Consent not recorded | `/subscribers` / Subscriber | Not moved | Consent and unsubscribe stored | Medium |
| Ratings and sales figures | Invented numbers (`app.js:153`) | Fixed text | Misleading claims | `/products/{id}/reviews` / Review | Dropped | Only customers with a delivered order can review | High |
| Backup | JSON download with a factory reset button | localStorage | Data loss | `/admin/backup/catalogue` | – | See BACKUP_RECOVERY.md | Medium |
| Arabic | Product names only | Fixed text | – | `…Ar` columns | Names imported | Whole store works right to left | Medium |

## Content that still needs a decision
- The three car purifier photos are the same picture, and two home purifiers share one.
- The story page still says "Two Discovery Vials included inside every flacon parcel". Confirm or remove it. The "Next-Day UAE Delivery" claim was already replaced with neutral text.
- The three-piece set at AED 549 was not carried over because it includes the coffret line.
