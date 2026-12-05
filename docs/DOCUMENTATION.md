# OneHarbor — System Documentation

OneHarbor is a multi-user personal finance tracker with an AI financial advisor, plus a set of household tools. Each account logs income and expenses, sets budgets, tracks bills, debts and savings goals, and can get Gemini-powered answers that take its own figures into account. The same account also keeps a grocery list, tasks, a cookbook and a meal plan.

- Currency: Philippine Peso (₱)
- Architecture: TypeScript SPA (client) + Express REST API (server) + PostgreSQL
- Clients: web, and an Android app (a Capacitor shell that opens the live site, so deploys reach it without a new APK)
- Auth model: accounts with per-user data isolation and an administrator role

Setup, deployment and APK instructions are in the [README](../README.md).

---

## 1. Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla TypeScript SPA, Vite 6, custom hash router |
| Android | Capacitor 8 (`@capacitor/app`, `filesystem`, `share`) |
| UI | One stylesheet on design tokens, Lucide icons, self-hosted Bricolage Grotesque and Plus Jakarta Sans |
| Charts | Chart.js 4 |
| Markdown/sanitization | `marked` + `DOMPurify` (advisor chat) |
| Backend | Node.js, Express 4, TypeScript |
| DB access | `pg`, raw parameterized SQL (no ORM) |
| Validation | Zod 4 |
| Auth | `jsonwebtoken` + `bcryptjs` |
| AI | `@google/genai` (default model `gemini-3.6-flash`) |
| Database | PostgreSQL |
| Migrations | `node-pg-migrate` |
| Testing | Vitest, Supertest, a PostgreSQL smoke test |
| CI | GitHub Actions |
| Hosting | Vercel (static client + serverless API); Render as an alternative |

---

## 2. Architecture

```
client/
  capacitor.config.ts      Android app settings
  android/                 generated native project (branding and signing edited)
  src/css/tokens.css       colours, type, spacing
  src/css/index.css        all component styles
  src/ts/
    main.ts                bootstrap, navigation, toasts
    router.ts              hash router
    api.ts / http.ts       API calls and the shared fetch wrapper
    auth.ts                session
    config.ts              API address and cookie-vs-token choice
    platform.ts            Android back button and file saving
    update-notice.ts       Android "update available" card
    views/                 one module per finance page
    modules/               feature modules: groceries, tasks, cookbook, meals
    utils/                 DOM-free logic (dates, CSV, payoff, calculator)
    demo/                  in-browser mock of the API

server/src/
  app.ts                   Express app (proxy trust, CORS, headers, routes)
  index.ts                 database init + listen
  routes/ controllers/     finance REST endpoints, parameterized SQL
  modules/                 feature modules: groceries, tasks, cookbook, meals
  middleware/              auth, rate limiting, validation
  services/                payoff simulator, advisor
  utils/dates.ts           the user's "today"
  db/connection.ts         pool, type parsers, TLS settings
  db/init.ts               creates and upgrades the schema on start
server/migrations/         node-pg-migrate
api/index.ts               Vercel Function wrapping the Express app
```

OneHarbor is a modular monolith. The home features live in `modules/` folders whose only public surface is their `index.ts`, enforced by lint. See [ARCHITECTURE.md](ARCHITECTURE.md) for the rules, how to add a module, and how it scales.

---

## 3. Core Features

- **Transactions** — create, edit, delete, filter by type, period and text, paginate, export every match to CSV (formula-safe).
- **Budgets** — 3 to 5 allocation groups totalling 100%, monthly limits per category, over-budget flags, suggested group amounts from income. Categories in `debt_payments` or `tithes` count toward `savings` or `wants` when no such group is allocated.
- **Bills and to-buy items** — due-date badges; completing an item records an expense in the same database transaction. Reopening asks whether to keep or remove that expense.
- **Debts** — snowball and avalanche simulation. The monthly budget stays fixed, so a cleared debt's minimum rolls to the next. Plans that cannot finish within 30 years are reported as such.
- **Savings goals** — contributions, completion that follows the amounts, a planning calculator.
- **Dashboard** — available balance, money set aside, month totals, health score, upcoming bills, recent activity, spending by category, 6-month trend. Expenses filed under a savings category (Savings, Emergency Fund, Investments) are money set aside: they lower the available balance but are not counted as spending.
- **Health score (0–100)** — over the last 90 days: savings rate (40 points, full at 20%), monthly debt payments against income (30, none at 40%), overdue bills (15) and months of spending covered by money kept (15, full at 3). A debt with no minimum payment counts 5% of its balance a month. With no income in the period there is no score.
- **Advisor** — Gemini chat with the user's figures as context. History shows the newest 50 messages. Limited to 20 messages per account per 10 minutes.
- **Groceries** — a checklist grouped by aisle (the aisle is guessed from the name), with quantity, unit and an estimated price per line, and running totals. A quantity is 0.01 to 100,000; a scaled recipe amount below 0.01 becomes 0.01. "Buy again" chips come from past trips, kept for 180 days. **Finish shopping** removes the checked items and can record one Groceries expense, in the same database transaction.
- **Tasks** — four priorities (urgent, high, medium, low), due dates, and an optional "in progress" status. A task can have steps (subtasks, one level) with a progress bar. Finishing a task finishes its steps; reopening a step, or adding one, reopens a finished task. Views: Today (due today or overdue), Upcoming, All open, Done.
- **Cookbook** — dishes you cook or order, each with meal types, servings, prep time, ingredients (quantity, unit, name), instructions and a favorite flag. Search covers dish names and ingredients. "Add to groceries" scales the ingredients to the servings asked for.
- **Meal plan** — breakfast, lunch, dinner and snack for each day of a week (Monday first). A meal is a cookbook dish or free text. **Shopping list** adds the ingredients of every planned dish in a date range to the grocery list; a dish planned twice counts twice, and matching items are topped up instead of repeated.
- **Account** — change the password (signs out every other device), download everything in the account as one JSON file, sign out everywhere, and delete the account with its data (password and the word DELETE required; administrator accounts cannot be deleted here). Not available in demo mode.
- **Demo mode** — every feature on sample data in the browser, with no server calls. Its code downloads only when the demo is opened.
- **Update notice (Android)** — compares the installed version with the latest GitHub release and links to its APK. See the [README](../README.md#update-notices).

---

## 4. Database

Tables: `users`, `categories`, `transactions`, `budgets`, `debts`, `savings_goals`, `bills_and_items`, `user_budget_allocations`, `chat_messages`, `admin_access_log`, `rate_limits`, `revoked_tokens`, and for the home modules `grocery_items`, `tasks`, `dishes`, `dish_ingredients`, `meal_plan_entries`. User data carries `user_id` with `ON DELETE CASCADE` (ingredients follow their dish), so deleting a user deletes their data. `admin_access_log.target_user_id` becomes NULL instead, so the record of an administrator's access outlives the account. `bills_and_items.paid_transaction_id` links a completed item to its expense. Finished grocery items keep `archived_at` so they can be suggested again. A planned meal keeps its `title` if its dish is deleted. Home-module data is private to each account; sharing it between people is not built.

The schema is applied two ways, which must be kept in step:

1. `server/migrations/` (`npm run migrate:up`), used by Render and CI.
2. `db/init.ts` on server start, used by Vercel. It runs in one transaction under an advisory lock.

Add a migration for every change and mirror it in `init.ts`; CI runs both against PostgreSQL.

**Types:** `NUMERIC` is parsed to a JS number. `DATE` is left as a `YYYY-MM-DD` string so it never shifts across time zones.

**Dates:** clients send their local date in `X-Client-Date`. The server accepts it within a day of UTC and otherwise uses `APP_TIMEZONE` (default `Asia/Manila`).

---

## 5. Authentication

- Passwords are bcrypt hashes. Registration needs at least 8 characters.
- A 7-day JWT is set as an `httpOnly` cookie. Same-origin web deployments use only the cookie.
- The Android app and split-origin deployments also keep the token and send it as `Authorization: Bearer`.
- Every protected request re-checks that the account exists and is active.
- The password-only "owner" sign-in exists only in local development.
- `ADMIN_EMAIL` + `ADMIN_PASSWORD_HASH` create the developer account. Their email and username cannot be registered by others, and an existing non-admin account is never promoted automatically (use `npm run promote-user`).
- Each token has an id (`jti`). Logout records it in `revoked_tokens`, so that token is refused everywhere before it expires.
- Changing the password, or **Sign out everywhere**, sets `users.sessions_valid_after`; tokens issued before it are refused. Changing the password issues the current device a new token.

---

## 6. Security

- Zod validates write endpoints; SQL is parameterized.
- Every query on user data is filtered by the signed-in account; a request without one fails (`utils/user.ts`).
- User and model text is escaped or sanitized before it reaches `innerHTML`.
- CORS allows the configured origins, the deployment's Vercel hostnames and the Android app's `https://localhost` (used only by an app built with `ANDROID_BUNDLED=1`; the default app is same-origin). State-changing requests from other origins are refused.
- The web app is served with a Content-Security-Policy (`vercel.json`, `render.yaml`).
- Rate limits: login 20 and registration 10 per address per 15 minutes; advisor 20 per account per 10 minutes. Counters are kept in the database (`rate_limits`), so all server instances share them; if the database is unreachable, each instance counts in memory.
- Login is also capped at 30 attempts per account per 15 minutes from any number of addresses, so spreading guesses across addresses does not help. Its owner can be held up by someone guessing at it, for at most 15 minutes after the guessing stops.
- Sessions are HS256 tokens valid for 7 days, each with its own id. Logging out records that id in `revoked_tokens`, so the token is refused everywhere, including copies; other sessions of the same account stay signed in.
- The session cookie is `SameSite=Lax` where the web app and API share an origin (Vercel) and `None` otherwise; `COOKIE_SAMESITE` overrides it.
- Behind a proxy, `TRUST_PROXY` sets the hop count (default 1 on Vercel and Render).
- Database TLS certificates are verified only when `DB_CA_CERT` or `DB_SSL_REJECT_UNAUTHORIZED=true` is set; the server logs a warning otherwise.
- The advisor sends the question, recent chat and a financial summary to Google Gemini. The chat screen says so.
- The Android app disables device backup, so the stored session is not copied off the phone.

---

## 7. API Reference

All routes are under `/api` and need a session, except `/api/auth/*` and `/api/health`. In the home-module routes, an `:id` that is not a whole number from 1 to 2147483647 is a 400.

| Area | Routes |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Transactions | `GET /transactions?type=&category_id=&from=&to=&search=&limit=&offset=`, `POST`, `PUT /:id`, `DELETE /:id` |
| Budgets | `GET /budgets?month=&year=`, `POST` (upsert), `DELETE /:id`, `GET /budgets/suggest?income=`, `GET`/`PUT /budgets/allocation` |
| Bills | `GET /bills?item_type=&status=`, `POST`, `PUT /:id` (`remove_payment` with `status: "pending"`), `DELETE /:id`, `POST /:id/pay-or-buy` |
| Debts | `GET /debts`, `POST`, `PUT /:id`, `DELETE /:id`, `GET /debts/payoff?method=snowball\|avalanche&extra_payment=` |
| Savings | `GET /savings`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /:id/contribute` |
| Groceries | `GET /groceries`, `GET /groceries/suggestions`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /groceries/finish` (`log_expense`, `amount`) |
| Tasks | `GET /tasks?scope=open\|done` (subtasks nested), `POST` (`parent_id` makes a subtask), `PUT /:id`, `DELETE /:id` |
| Dishes | `GET /dishes`, `POST`, `PUT /:id` (`ingredients` replaces the list), `DELETE /:id`, `POST /:id/to-groceries` (`servings`) |
| Meals | `GET /meals?from=&to=` (62 days at most), `POST`, `PUT /:id`, `DELETE /:id`, `POST /meals/shopping-list` (`from`, `to`) |
| Dashboard | `GET /dashboard/summary`, `GET /categories?type=` |
| Advisor | `POST /advisor/chat`, `GET`/`DELETE /advisor/history` |
| Account | `GET /account/export`, `POST /account/password` (`current_password`, `new_password`), `POST /account/logout-all`, `DELETE /account` (`password`). Password checks are limited to 10 per account per 15 minutes |
| Admin | `GET /admin/users`, `GET /admin/users/:id/overview` (logged, read-only) |
| Health | `GET /health` |

---

## 8. Testing & CI

- `server/tests/` — API behavior with the database faked, including regression tests for the dates, payoff, payment, proxy and bootstrap fixes, and every home-module route (`home.test.ts`).
- `server/scripts/smoke-db.cjs` — end-to-end flows on a real PostgreSQL database, including every home-module route, awkward text in array parameters, a forced overlap of two grocery merges, account isolation, and that deleting an account removes its data.
- `client/src/ts/**/*.test.ts` — router, calculator, savings math, sanitizer, dates, CSV, payoff, session transport and query strings.
- `client/src/ts/modules/` — demo-mode behavior across modules, a parity test that runs the server's grocery merge and the demo copy on the same input, and page tests for Groceries, Tasks, Cookbook and Meal plan that render in happy-dom and click through them.
- `.github/workflows/ci.yml` — server, client and database jobs on Node 24.
- `.github/workflows/android.yml` — builds the APK on demand, and publishes it on `v*` tags.

The finance pages have no page tests yet.

To run the database test locally, point it at a throwaway database whose name ends in `_smoke`: `DB_NAME=oneharbor_smoke npm run build && npm run migrate:up && npm run test:db` in `server/`. Starting from an empty database without `migrate:up` tests the `init.ts` path instead.
