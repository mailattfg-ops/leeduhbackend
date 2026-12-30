# Deployment

Nothing is deployed yet. Do every step on staging first.

## Order of work
1. **Supabase**: one project for staging and one for production. Create a public bucket named `media` and a **private** bucket named `customer-photos`. Follow [AUTHENTICATION.md](AUTHENTICATION.md).
2. **API**: apply `render.yaml` in Render, or use Railway with the same commands.
3. **Website**: set `API_ORIGIN` in Vercel to the API's address and deploy it. The API must be running, because the website asks it for the content of each page.
4. Set `FRONTEND_URL` on the API to the exact website address, and redeploy.
5. Import the catalogue once, from your machine with the production `DATABASE_URL`: run `npm run import:catalogue` to preview, then add `-- --apply`. The product photos are served by the website under `/images`.
6. Create the owner account and set up its two-step sign-in.
7. Run the checks below.

## Environment
| Name | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Supabase session pooler (port 5432). This is a long-running server, so the transaction pooler is not needed. |
| `DIRECT_URL` | Session mode or direct connection (port 5432), for migrations |
| `FRONTEND_URL` | Website address, no slash at the end |
| `TRUST_PROXY_HOPS` | `2` behind Vercel and Render. Confirm on staging that the log shows the visitor's address, otherwise rate limits hit everyone together. |
| `AUTH_DRIVER`, `STORAGE_DRIVER` | `supabase` |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | From Supabase; the last one is secret |
| `EMAIL_DRIVER` | `off` until the sending domain is verified, then `resend` with `RESEND_API_KEY` and `EMAIL_FROM` |
| `ORDER_REQUESTS_ENABLED` | `false` until the business approves unpaid orders |
| `STAFF_MFA_REQUIRED` | Leave unset (true). Production refuses `false`. |
| `SUPABASE_MEDIA_BUCKET`, `SUPABASE_PRIVATE_BUCKET` | Only if the buckets have other names |
| `GOOGLE_AUTH_ENABLED` | `false` until tested |

## Things to know
- **Do not use a sleeping host.** Render's free service stops after 15 minutes without traffic, which also stops emails and the release of held stock. It cannot run the migration step either.
- Emails older than three days are not sent, so turning email on later does not send old news.

## Check after each deployment
- `/health/ready` answers `ok`.
- Register, confirm the email, sign in, reload: still signed in. This proves the cookie passes through the website's rewrite, which Vercel's documentation does not state explicitly.
- `/sitemap.xml` and `/robots.txt` open on the website address.
- A customer account cannot open `/admin`.
- Upload a photo; it appears on the product.
- A return photo opens for its customer and for staff, and answers 404 in a private window.
- Staff are asked for a code at sign-in.
- Send a product link in WhatsApp or check it with a preview tool, in both languages.

## Going back
Redeploy the previous version from the host's dashboard. Migrations are not reversed automatically, so keep them compatible with the previous version.

References: [Render blueprint](https://render.com/docs/blueprint-spec), [Render free limits](https://render.com/docs/free), [Vercel rewrites](https://vercel.com/docs/rewrites), [Supabase with Prisma](https://supabase.com/docs/guides/database/prisma).
