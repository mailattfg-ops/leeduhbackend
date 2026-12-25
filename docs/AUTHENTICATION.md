# Sign-in

Supabase Auth keeps and checks passwords. This API never stores one in production. After Supabase confirms a person, the API starts its own session (see [SECURITY.md](SECURITY.md)). The Supabase tokens are not sent to the browser.

`AUTH_DRIVER=local` is a stand-in for development and tests. Production refuses it.

**Status:** registration, email confirmation, sign-in, two-step setup and photo upload work on the staging project. Password reset (it needs the email templates below) and Google have not been run live.

## Set up Supabase
1. Create the project. Copy the URL, publishable key and secret key into the API's environment. Never put the secret key in the frontend.
2. Under Authentication → URL Configuration, set Site URL to the website and add these redirect URLs: `https://<site>/auth/confirm`, `https://<site>/auth/reset`, `https://<site>/api/v1/auth/google/callback`.
3. Set up custom SMTP (Resend provides it). On the free plan, projects created since 3 June 2026 cannot edit email templates without it.
4. Edit two templates so that links open our pages. This also stops mail scanners from using up the link:
   - Confirm signup: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}`
   - Reset password: `{{ .SiteURL }}/auth/reset?token_hash={{ .TokenHash }}`
5. Set `AUTH_DRIVER=supabase`, register on the site, confirm the email, then run `npm run staff:owner -- <email>`.

## Google
1. In Google Cloud, create an OAuth client and add Supabase's callback address (shown on the Google provider page in Supabase) to Authorized redirect URIs.
2. Enter the client id and secret in Supabase → Authentication → Providers → Google.
3. Set `GOOGLE_AUTH_ENABLED=true`. The button then appears.

The API runs the PKCE flow on the server. The verifier stays in a short-lived HttpOnly cookie.

## Two-step sign-in for staff
- Every staff account needs an authenticator app (TOTP). Until it is set up, the admin shows only the setup page, and the API answers 403 `MFA_SETUP_REQUIRED`.
- After that, each password sign-in also asks for the 6-digit code. Staff cannot sign in with Google.
- Lost phone: an owner uses Admin → Staff → Reset two-step sign-in. If no owner can sign in, run `npm run staff:reset-mfa -- <email>` with the production environment. Check who is asking first.
- `STAFF_MFA_REQUIRED=false` is for development only. Production refuses it.
- TOTP is switched on by default in Supabase; confirm it under Authentication → Multi-Factor.

## Sign-in limits
All sign-ins reach Supabase from this server's address, so Supabase could count every customer as one visitor. The API therefore forwards the visitor's address in `Sb-Forwarded-For`. Supabase uses it only when **IP address forwarding** is switched on under Authentication → Rate Limits. Switch it on before launch.

## Behaviour
- A guest's bag and wishlist join the account at sign-in.
- A password reset ends every session. A password change ends the others.
- Closing an account ends access at once.

References: [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), [Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [email templates](https://supabase.com/docs/guides/auth/auth-email-templates), [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
