# Turning on accounts for the live site

Until this is done the live site has no Account tab and no rated games; everything else works as before.
Do the steps in this order: a page at the new address needs the new code and the server's new address to be there already.
Google, Microsoft and email don't depend on each other: each shows up in the Account tab once its two variables are set.

The addresses are `https://qhess.thimble.au` (the page) and `https://api.qhess.thimble.au` (the server). To use others, change
`STATIC_HOSTS` in `src/client/server-address.js` too.

To try it first on this computer, run `start.bat`: the Account tab has a pretend sign-in (any name), and email codes are shown in the server's window.

## 1. Back up the live games

In Railway, open the `qhess` service's **Backups** tab and make a manual backup of its volume. The new version adds columns and
tables to the database the first time it starts. (Accounts need the volume: without one, signing in stays off.)

## 2. Put the new version live

Merge `user-logins` into `main` and push. Once CI passes, Pages and Railway update by themselves. Check that the site still plays.

## 3. The server's address

1. Railway > `qhess` service > Settings > Networking > **Custom Domain**: `api.qhess.thimble.au`, port 8000.
2. Railway shows two DNS records, a CNAME and a TXT (`_railway-verify…`). Add both where `thimble.au`'s DNS is managed, exactly as shown.
   If that is Cloudflare, set the CNAME to "DNS only".
3. Wait until Railway says it is ready, then open https://api.qhess.thimble.au/: the game should appear.

Keep the old `up.railway.app` address: the page at the `github.io` address uses it.

## 4. The page's address

1. GitHub > the repo's Settings > Pages > **Custom domain**: `qhess.thimble.au`. Do this before the DNS record, so nobody else can claim it.
2. Add a DNS record: CNAME, `qhess` → `<your GitHub user name>.github.io` (without the repo's name).
3. When GitHub has checked it, tick **Enforce HTTPS**.

Browsers keep settings and an unfinished single-player game per address, so players start afresh at the new one.

## 5. Turn accounts on

In Railway, the `qhess` service's **Variables**:

| Variable | Value |
| --- | --- |
| `QHESS_ID_SECRET` | a long random text, made with the command below |
| `QHESS_SERVER_URL` | `https://api.qhess.thimble.au` |
| `QHESS_PAGE_URL` | `https://qhess.thimble.au` |

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Keep a copy of `QHESS_ID_SECRET` in a password manager, and never change it. It is what recognises returning players: if it is lost or
changed, nobody can get back into their account. Never set `QHESS_DEV_LOGIN` on Railway.

## 6. Google

1. https://console.cloud.google.com/ > make a project "Qhess" > **Google Auth Platform**.
2. Branding: name Qhess, home page `https://qhess.thimble.au/`, privacy policy `https://qhess.thimble.au/privacy/`, authorised domain
   `thimble.au`. Google may ask you to prove the domain is yours, in Search Console (another DNS TXT record).
3. Audience: **External**, then **Publish app**. While it is in Testing, only the people you list can sign in.
4. Data access: add nothing. Qhess only asks for `openid`.
5. Clients > Create client > **Web application**. Authorised redirect URI:
   `https://api.qhess.thimble.au/api/account/callback/google`
6. In Railway, set `QHESS_GOOGLE_CLIENT_ID` and `QHESS_GOOGLE_CLIENT_SECRET`.

## 7. Microsoft

1. https://entra.microsoft.com/ > App registrations > **New registration**. This needs an Azure account with a subscription.
2. Supported account types: **Any Entra ID Tenant + Personal Microsoft accounts**.
3. Redirect URI, type **Web**: `https://api.qhess.thimble.au/api/account/callback/microsoft`
4. Certificates & secrets > **New client secret**. Copy its *Value* (not its ID): it is shown only once.
5. In Railway, set `QHESS_MICROSOFT_CLIENT_ID` (the "Application (client) ID") and `QHESS_MICROSOFT_CLIENT_SECRET`.

The secret runs out after 24 months at most: put a reminder in your calendar to make a new one. Until you do, Microsoft sign-ins fail; no account is lost.

## 8. Email

1. https://resend.com/ > Domains > add `qhess.thimble.au`, and add the DNS records it shows.
2. API keys > make one that can only send (**Sending access**).
3. In Railway, set `QHESS_EMAIL_API_KEY`, and `QHESS_EMAIL_FROM` to `Qhess <signin@qhess.thimble.au>`.

Resend's free plan sends 100 emails a day, and Qhess stops at that many (`ALL_DAY` in `server/email-codes.js`).

## 9. Try it

- Sign in with each service on https://qhess.thimble.au, sign out and in again: the same name should come back.
- While signed in, "Add" the other services to the same account, so there is more than one way back in.
- Play a rated game against the computer at Expert, and see how long it thinks: it runs on Railway's processor.
