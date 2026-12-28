# Turning on accounts for the live site

Until this is done the live site has no Account tab and no rated games; everything else works.

Accounts work at the server's own address, **https://qhess-production.up.railway.app/**. The GitHub Pages copy has no Account tab:
browsers block sign-in cookies between unrelated sites. So share the Railway address with anyone who is to sign in.

Do step 1, then any of the ways to sign in. Each shows up in the Account tab once its two variables are set, and the tab itself
once there is one.

To try it first on this computer, run `start.bat`: the Account tab has a pretend sign-in (any name), and email codes are shown in the
server's window.

## 1. Railway

Railway > the `qhess` service > **Variables**. Railway may hold the changes until you press **Deploy**.

| Variable | Value |
| --- | --- |
| `QHESS_SERVER_URL` | `https://qhess-production.up.railway.app` (no `/` at the end) |
| `QHESS_ID_SECRET` | a long random text, made with the command below |

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

- Keep a copy of `QHESS_ID_SECRET` in a password manager, and never change it. It is what recognises returning players: if it is lost or
  changed, nobody can get back into their account.
- Never set `QHESS_DEV_LOGIN` on Railway.
- The service needs its volume and `QHESS_DB` (README, "Saved games and the games page"). Without them, signing in stays off.

## 2. Google

1. https://console.cloud.google.com/ > make a project "Qhess" > **Google Auth Platform**, and fill in what it asks: the name Qhess, and
   your email address as the contact.
2. Audience: **External**. Leave it in **Testing**, and add yourself and your friends under **Test users**, by their Google address.
   Nobody else can sign in with Google (up to 100 people). Opening it to everyone needs a domain of your own: see the end.
3. Data access: add nothing. Qhess only asks for `openid`.
4. Clients > Create client > **Web application**. Authorised redirect URI:
   `https://qhess-production.up.railway.app/api/account/callback/google`
5. In Railway, set `QHESS_GOOGLE_CLIENT_ID` and `QHESS_GOOGLE_CLIENT_SECRET`.

## 3. Microsoft (optional)

1. https://entra.microsoft.com/ > App registrations > **New registration**. This needs an Azure account with a subscription.
2. Supported account types: **Any Entra ID Tenant + Personal Microsoft accounts**.
3. Redirect URI, type **Web**: `https://qhess-production.up.railway.app/api/account/callback/microsoft`
4. Certificates & secrets > **New client secret**. Copy its *Value* (not its ID): it is shown only once.
5. In Railway, set `QHESS_MICROSOFT_CLIENT_ID` (the "Application (client) ID") and `QHESS_MICROSOFT_CLIENT_SECRET`.

The secret runs out after 24 months at most: put a reminder in your calendar to make a new one. Until you do, Microsoft sign-ins fail; no
account is lost.

## 4. Email (needs a domain of your own)

The codes have to be sent from a domain you own, so leave this until there is one. Then:

1. https://resend.com/ > Domains > add the domain, and add the DNS records it shows.
2. API keys > make one that can only send (**Sending access**).
3. In Railway, set `QHESS_EMAIL_API_KEY`, and `QHESS_EMAIL_FROM` to `Qhess <signin@your-domain>`.

Resend's free plan sends 100 emails a day, and Qhess stops at that many (`ALL_DAY` in `server/email-codes.js`).

## 5. Try it

At https://qhess-production.up.railway.app/:

- Open the menu and the Account tab, sign in, sign out and in again: the same name should come back.
- With two ways to sign in, add the second to the same account, so there is more than one way back in.
- Play a rated game against the computer at Expert, and see how long it thinks: it runs on Railway's processor.

If the Account tab isn't there, look in Railway's deploy logs for a line starting "Signing in".

If Google or Microsoft says the redirect address doesn't match, compare it with the ones above, letter by letter.

## Later: a domain of your own

Accounts, ratings and games carry over, as long as `QHESS_ID_SECRET`, the database, and the Google and Microsoft registrations stay the
same. Everyone has to sign in once more.

1. Railway > Settings > Networking > **Custom Domain**, port 8000. Add both DNS records it shows, the CNAME and the TXT.
   The Railway server serves the page too, so one address is enough.
2. Add the new address's redirect URIs to the Google and Microsoft registrations, next to the old ones.
3. Change `QHESS_SERVER_URL` to the new address. From then on signing in works only there, not at the Railway address.
4. Google, to let everyone in: under Branding, give the home page, the privacy policy (`/privacy/`) and the domain, which Google may ask
   you to prove is yours. Then Audience > **Publish app**.

To keep the page on GitHub Pages at the domain, with the server at a subdomain of it, add the two to `STATIC_HOSTS` in
`src/client/server-address.js`, and set `QHESS_PAGE_URL` to the page's address.
