# OneHarbor

A multi-user personal finance tracker in Philippine pesos: transactions, budgets, bills, debts, savings goals and an AI advisor. Web app plus an Android app built from the same code.

- `client/` — TypeScript single-page app (Vite), also packaged for Android with Capacitor
- `server/` — Express API on PostgreSQL
- `api/` — entry point that runs the API as a Vercel Function

Details are in [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md).

## Run locally

Needs Node 22 or newer (`.nvmrc` pins 24) and PostgreSQL.

```bash
cp server/.env.example server/.env     # fill in the database settings and JWT_SECRET
cd server && npm ci && npm run migrate:up && npm run dev
cd client && npm ci && npm run dev     # http://localhost:5173
```

"Try the demo" on the first screen works with no server or database.

## Check your changes

```bash
cd server && npm run lint && npx tsc --noEmit && npm test
cd client && npm run lint && npm test && npm run build
```

There is also a smoke test against a real database. It writes data, so it only runs when the database name ends in `_smoke`:

```bash
createdb financewise_smoke
cd server && npm run build && DB_NAME=financewise_smoke npm run test:db
```

## Deploy

### Vercel (one project, web and API)

1. Import the repository with the **repository root** as the project root. `vercel.json` has the rest.
2. Set environment variables:

| Variable | Needed | Notes |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string. For serverless, use your provider's pooled connection |
| `JWT_SECRET` | yes | Long random string: `openssl rand -hex 32` |
| `DB_CA_CERT` or `DB_SSL_REJECT_UNAUTHORIZED=true` | recommended | Without one, the database certificate is **not** verified. Providers with their own CA (such as Supabase) need `DB_CA_CERT` |
| `ADMIN_EMAIL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` | optional | Developer account, created on first start |
| `GEMINI_API_KEY` | optional | Enables the advisor. `GEMINI_MODEL` overrides the default `gemini-3.6-flash` |
| `CLIENT_ORIGIN` | custom domain | Extra origins allowed to call the API |
| `COOKIE_SAMESITE` | rarely | `lax` (default on Vercel), `strict` or `none` (default on other production hosts, where the web app and API are on different sites) |

3. Deploy. The database tables are created and upgraded on the first request.
4. Check `https://<your-app>/api/health` reports `"connected": true`.

`ADMIN_EMAIL` never promotes an account that already exists. To promote one: `npm run promote-user -- you@example.com`.

### Render (two services)

`render.yaml` defines both services and runs migrations on build. After the first deploy, confirm that rate limiting sees real client addresses; set `TRUST_PROXY` to the number of proxy hops if it does not.

## Android app (APK)

The app is a thin shell that opens your deployed website (the address in `VITE_API_ORIGIN`), so **deploy first**. Every deploy reaches the phone the next time the app opens; you do not rebuild the APK for it. It needs an internet connection; offline it shows a "You're offline" page with a Try again button. To build an app that carries its own copy of the pages and works offline instead, set `ANDROID_BUNDLED=1` when building.

### Build it on GitHub

1. In the repository, **Settings → Secrets and variables → Actions → Variables**: add `VITE_API_ORIGIN` with your server address, for example `https://your-app.vercel.app`.
2. **Actions → Android APK → Run workflow**. Download the `OneHarbor-apk` artifact.

Without a signing key this produces a **debug** APK. It is fine for testing, but each build is signed differently, so you have to uninstall before installing the next one.

### Sign it and publish a download

Create a key once, and keep the file and its passwords somewhere safe. If you lose them, existing installs can never be updated.

```bash
keytool -genkeypair -v -keystore oneharbor.jks -alias oneharbor -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 oneharbor.jks > oneharbor.jks.base64
```

Add these repository **secrets**: `ANDROID_KEYSTORE_BASE64` (contents of the `.base64` file), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`oneharbor`), `ANDROID_KEY_PASSWORD`. Never commit the key.

Then tag a release:

```bash
git tag v1.0.0 && git push origin v1.0.0
```

The signed APK is attached to the release, and this link always gives the newest one:

`https://github.com/<owner>/<repo>/releases/latest/download/OneHarbor.apk`

Android asks users to allow installs from their browser the first time. Publishing on Google Play is a separate process and needs an app bundle (`./gradlew bundleRelease`).

### Update notices

Page and feature changes arrive on their own, because the app opens the live site. The notice below is for the app shell itself (new permissions, plugins, icon, or a change to the app's settings), which only a new APK can change.

When the app opens, or returns to the front after an hour, it asks GitHub for the latest release. If that release has a higher version than the installed app, a card appears with an **Update** button that opens the APK download in the phone's browser.

To send an update, push a higher version tag (`v1.1.0` after `v1.0.0`).

- Only signed releases are offered. Pre-releases and `dev-` test builds are ignored, and test builds never show the notice.
- This is a notice inside the app, not a push notification: nothing appears while the app is closed.
- The repository must stay public. Its address is set in `client/src/ts/update-notice.ts`.

### Build it on your own machine

Needs Android Studio (with JDK 21).

```bash
cd client
VITE_API_ORIGIN=https://your-app.vercel.app npm run build:android
npx cap open android
```

In PowerShell: `$env:VITE_API_ORIGIN='https://your-app.vercel.app'; npm run build:android`.

The app ID is `com.geloanalytics.oneharbor` (`client/capacitor.config.ts`). Change it **before** the first release if you want a different one; it cannot change afterwards.
