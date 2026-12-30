# OneHarbor — System Documentation

OneHarbor is a multi-user personal finance tracker with an AI financial advisor, plus a set of household tools. Each account logs income and expenses, sets budgets, tracks bills, debts and savings goals, and can get Gemini-powered answers that take its own figures into account. The same account also keeps a grocery list, tasks, a cookbook, a meal plan and notes.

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
| Markdown/sanitization | `marked` + `DOMPurify` (advisor chat) |
| Backend | Node.js, Express 4, TypeScript |
| DB access | `pg`, raw parameterized SQL (no ORM) |
| Validation | Zod 4 |
| Auth | `jsonwebtoken` + `bcryptjs` |
| AI | `@google/genai` (default model `gemini-3.5-flash-lite`, falling back to `gemini-3.6-flash`) |
| Database | PostgreSQL |
| Migrations | `node-pg-migrate` |
| Testing | Vitest, Supertest, a PostgreSQL smoke test |
| CI | GitHub Actions |
| Hosting | Vercel (static client + serverless API) |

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
    modules/               feature modules: groceries, tasks, cookbook, meals, notes, planner (the Budget page's planning)
    utils/                 DOM-free logic (dates, CSV, payoff, calculator)
    demo/                  in-browser mock of the API

server/src/
  app.ts                   Express app (proxy trust, CORS, headers, routes)
  index.ts                 database init + listen
  routes/ controllers/     finance REST endpoints, parameterized SQL
  modules/                 feature modules: groceries, tasks, cookbook, meals, notes, planner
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

- **Transactions** — create, edit, delete, filter by type, category, period and text, paginate, export every match to CSV (formula-safe). A new expense can say what it pays for (a bill, a debt, a savings goal or set-aside money), which does the same as paying from that page. The type of a linked entry cannot be switched in the form. **Borrowed money** is a type of its own: it raises the balance and its wallet but is never counted as income, so it changes no plan or total of what was earned, and it has no category. When adding it, say whether it goes on the Debts page as a new debt, adds to one there, or is already listed under Debts or Bills. Changing or deleting the entry moves that debt with it; a debt left with nothing borrowed is removed. **Money lent** and **Paid back to me** are types too, see below.
- **Budget periods** — an account can budget by the calendar month, by a month from a day it chooses, or from each of two paydays to the next (Overview or Budget, **Budget period**). With one day, such as the 15th, everything from the 15th to the 14th is one month, however many salaries arrive in it; once the first is in, the rest are expected until the day they came the month before has passed. A period runs from its day to the day before the next, and the Overview figures, budget limits, carry-over, reserved money and the Advisor all follow it. A payday past the end of a short month falls on its last day; with two paydays the earlier must be the 27th or before. With none set, periods are calendar months. Pay that arrives early needs no change: income recorded in the **Salary** category up to 5 days before a payday starts the new period on that day. Until then a weekend payday is expected on the Friday; holidays are not known in advance. A limit is stored under the scheduled payday, so it stays in its period either way. Bills and debt due days are unaffected.
- **Joined pay periods** — with two paydays, **Join with …** on the Budget page makes a pay period and the next one a single period, for a month when the pay arrives together or has to last through both; **Split into two** undoes it. Only that pair changes. The pair is planned under its first half's month, holds the bills, debts and expected income of both, expects both salaries until they are in, and is one period everywhere. Nothing is moved or deleted: limits, entries and expected income return to their own half when it is split. While joined, a category with a limit in each half uses the later one. A period already in a pair cannot be joined again.
- **Budget** — one page for planning a pay period (or month) and then tracking it; ‹ and › plan ahead or look back. Four figures lead: what is coming in, bills and debts due, category limits (less the bills inside them) and what is left. With two paydays both periods of the month are listed beside each other; the month is the periods whose middle falls in it (with the 15th and 30th, December is 30 November to 29 December).
  - **Money coming in** needs no typing: each payday is expected to bring the salary it brought last time. An entered line named Salary replaces that estimate, any other line is added to it, and each part counts what was recorded once that is more. A period that has ended shows what was received.
  - **Bills & debts due** are read from where they are kept: items due in the period, later payments of monthly bills (up to the number left), and each active debt's minimum, capped at its balance (a limit on the debt payment category covers these). Any can be left out of a month, for instance a loan entered both as a bill and as a debt. An overdue bill is charged to the period under way; items with no due date are mentioned but not counted.
  - **Category limits** have over-budget flags and say how much of each is bills. **Copy last limits** copies the latest earlier period's limits that this one lacks. A limit ticked to carry over adds what was not spent to the next period. A limit belongs to the period holding the day it was set for, so limits made by calendar month show up in the pay period that holds the 1st.
  - **Set aside** money and **allocations** (3 to 5 groups totalling 100%, with suggested amounts from the period's income; `debt_payments` and `tithes` categories count toward `savings` or `wants` when no such group is allocated) are on the same page. The planning figures come from `services/planner.ts`, which demo mode copies.
- **Reserved and free to spend** — money still in the balance but spoken for is not recorded as an expense. Reserved is the unspent part of this period's limits (with carried money), plus pending bills due today or overdue that a limit does not cover (a bill is not held back before its due date, or if it has none), plus money set aside by hand (Budget page, **Set aside**). Free to spend is the balance less that. Spending set-aside money records an expense that does not count against a limit. Items to buy are not reserved, and savings goals are already out of the balance. Spending money kept in a goal for this period (see **Savings goals**) is added to it.
- **Wallets** — cash, bank and e-wallet balances. A transaction or payment can name a wallet; **Move money** transfers between them without counting as income or spending. A wallet's starting amount is added to the balance. Deleting a wallet keeps its transactions. Finishing a grocery trip does not ask for a wallet, and the CSV export has no wallet column.
- **Bills and to-buy items** — due-date badges; completing an item, from the list or the edit form, records an expense in the same database transaction (the form lets you skip it). Paying from the list asks for the amount, date and wallet. A monthly item adds next month's copy, with the planned amount, when paid; reopening removes that copy if it is still unpaid. It repeats without end, or for a set number of payments, such as an installment. One with a set number shows what is left in total, and the bills-to-pay totals count all of it. The page leads with what is due before the next payday. Reopening asks whether to keep or remove the expense.
- **Debts** — **Pay** lowers the balance and records a Debt Payment expense. Editing a balance records nothing. An optional due day shows when the next payment falls, and says when a day has passed with no payment recorded. The page shows what the debts cost in interest a month and the date the minimum payments clear them. Snowball and avalanche simulation, with an optional extra monthly payment and the time and interest it saves. The monthly budget stays fixed, so a cleared debt's minimum rolls to the next. Plans that cannot finish within 30 years are reported as such.
- **Owed to you** (Debts page) — money lent to other people, one line per person, until it is paid back. Lending lowers the balance and its wallet but is not spending; being paid back raises them but is not income. **Lend money** starts a loan (or adds to the same person's, whatever the case of the name), with an optional date to pay by; money given before the user kept records is listed without touching the balance. **Got paid** takes part or all of it and refuses more than is owed. **I don't expect the rest back** stops counting it. An expense can be turned into money lent by editing its type. What someone owes is worked out from their entries (`loans_given`, `services/lending.ts`), so editing or deleting an entry corrects it, and a loan left with no entries is removed. The Overview counts it in net worth, never in the balance or as money still to come, and mentions a loan past its date. The Advisor is told the total but not the names.
- **Savings goals** — contributions, recorded as money set aside unless unticked (for money saved earlier), completion that follows the amounts, a planning calculator. A goal with a date shows what it needs each month, and the total is shown above the goals. **Withdraw** takes money back out and records it as money coming back, not as income. **Spend it from** (`spend_from`) marks a goal as spending money that is only being kept for later. The Overview counts it as the user's from that day: the time until the next payday is split there, each part with its own amount, daily figure and the bills due in it (`stages` in `services/outlook.ts`), so later money is never spread over the days before. A later part that cannot pay its bills holds money back from the earlier one. Once the day comes, the Overview suggests withdrawing it; withdrawn or not, it counts once.
- **Payments stay in step** — deleting an expense that came from a bill, debt or goal reopens the bill, adds the amount back to the debt, takes it out of the goal, or sets it aside again (deleting a withdrawal puts it back in the goal). Changing its amount adjusts them the same way, and correcting a paid bill's amount or category corrects its expense.
- **Categories** — each account adds, renames, regroups and deletes its own expense categories, from Transactions or Budget. Deleting one moves its records to another category or leaves them uncategorized, and removes its budget limits.
- **Dashboard** — available balance, money saved and this period's income, spending and savings, then two views. **This pay period** (**This month** without paydays) opens with four figures: what is left until the next payday once the bills, planned purchases and debt minimums due by then and money set aside are taken out (and how much a day that is), what is still to pay by then, what the next pay leaves after its own bills, and how much of this period's income is kept so far. **Needs your attention** lists up to four things to act on, most pressing first: a shortfall, payments past due, a next pay that does not cover its bills, more spent than came in this period, limits passed and debt interest (`utils/attention.ts`). Below are free to spend with what is reserved, this period's spending by category, everything due before the next payday and after it, and recent activity. **Big picture**: net worth (cash and savings less debts), total debt with its monthly interest and when the minimum payments clear it, and plain totals since the first record: income, spending, money put in savings, money borrowed and the largest categories. Nothing is averaged or set against an earlier period, because spending differs too much from one to the next. `services/insights.ts` still works out averages, a health score and period totals, and the API returns them, but no page shows them. Entries can be recorded ahead under the day they are for: the balance shown is today's, with the later entries beside it, and what is dated from the next payday on counts towards the next pay. What is due and expected comes from the Budget page's plan, so a line left out there is left out here. Expenses filed under a savings category (Savings, Emergency Fund, Investments) are money saved: they lower the available balance but are not counted as spending, and income filed there is money coming back out. `services/overview.ts` loads the figures; `services/insights.ts` and `services/outlook.ts` work them out, and demo mode copies both.
- **Health score (0–100)** — over the complete periods of about the last three months (leading ones with no income are skipped, and one the records began well into counts only until there is another; until one is complete, an estimate from the current one): savings rate (30 points, full at 20%), months of spending covered by money kept (25, full at 3), monthly debt payments against income (20, none at 40%), overdue bills (15) and budget limits not exceeded (10). Without any limits that part is left out and the rest scaled to 100. A factor short of full marks says what would earn them. A debt with no minimum payment counts 5% of its balance a month. With no income there is no score.
- **Advisor** — Gemini chat with the user's figures as context, including the Overview's: balance, what is due before the next payday, what that leaves and the next pay. It is told not to average or compare periods. History shows the newest 50 messages. Limited to 20 messages per account per 10 minutes.
- **Groceries** — a checklist grouped by aisle (the aisle is guessed from the name), with quantity, unit and an estimated price per line, and running totals. A quantity is 0.01 to 100,000; a scaled recipe amount below 0.01 becomes 0.01. "Buy again" chips come from past trips, kept for 180 days. **Finish shopping** removes the checked items and can record one Groceries expense, in the same database transaction.
- **Tasks** — four priorities (urgent, high, medium, low), due dates, and an optional "in progress" status. A task can have steps (subtasks, one level) with a progress bar. Finishing a task finishes its steps; reopening a step, or adding one, reopens a finished task. Views: Today (due today or overdue), Upcoming, All open, Done.
- **Cookbook** — dishes you cook or order, each with meal types, servings, prep time, ingredients (quantity, unit, name), instructions and a favorite flag. Search covers dish names and ingredients. "Add to groceries" scales the ingredients to the servings asked for.
- **Meal plan** — breakfast, lunch, dinner and snack for each day of a week (Monday first). A meal is a cookbook dish or free text. **Shopping list** adds the ingredients of every planned dish in a date range to the grocery list; a dish planned twice counts twice, and matching items are topped up instead of repeated.
- **Notes** — a title and text, pinned notes first, search over titles, text and file names. Web addresses in the text become links (`http`, `https` and `www.` only). Up to 12 pictures or files per note, 3 MB each and 50 MB per account, kept in the database. All accounts together hold up to 200 MB of files (`MAX_TOTAL_FILE_MB` changes it). Photos over 400 KB are redrawn at 1600 pixels or less before upload. PNG, JPEG, GIF and WebP files are shown as pictures; everything else is a download, and the server sends every file as plain bytes. Changes in the editor, including removing a file, apply on **Save note**.
- **Account** — change the password (signs out every other device), download everything in the account as one JSON file, sign out everywhere, and delete the account with its data (password and the word DELETE required; administrator accounts cannot be deleted here). Not available in demo mode.
- **Demo mode** — every feature on sample data in the browser, with no server calls. Its code downloads only when the demo is opened.
- **Update notice (Android)** — compares the installed version with the latest GitHub release and links to its APK. See the [README](../README.md#update-notices).

---

## 4. Database

Tables: `users`, `categories`, `transactions`, `budgets`, `debts`, `loans_given`, `savings_goals`, `bills_and_items`, `user_budget_allocations`, `chat_messages`, `admin_access_log`, `rate_limits`, `revoked_tokens`, `wallets`, `wallet_transfers`, `reserves`, and for the home modules `grocery_items`, `tasks`, `dishes`, `dish_ingredients`, `meal_plan_entries`, `notes`, `note_attachments` (the file itself is in `data`), `plan_items` and `plan_exclusions` (bills and debts left out of a month). User data carries `user_id` with `ON DELETE CASCADE` (ingredients follow their dish), so deleting a user deletes their data. `admin_access_log.target_user_id` becomes NULL instead, so the record of an administrator's access outlives the account. `bills_and_items.paid_transaction_id` links a completed item to its expense, and `transactions.debt_id` / `savings_goal_id` / `reserve_id` link a transaction to what it paid; `transactions.wallet_id` is where the money was. A wallet's balance is its starting amount plus its transactions and transfers, never stored. `users.pay_days` holds the paydays; a limit's `year`, `month` and `start_day` give the day its period began. `budgets.rollover` marks a limit whose leftover carries forward, and `bills_and_items.repeat_monthly` / `repeat_day` / `repeat_left` / `next_bill_id` drive monthly items. `categories` rows with no `user_id` are the defaults; an account gets its own copy the first time it needs one, and its earlier records move to that copy. Finished grocery items keep `archived_at` so they can be suggested again. A planned meal keeps its `title` if its dish is deleted. Home-module data is private to each account; sharing it between people is not built.

The schema is applied two ways, which must be kept in step:

1. `server/migrations/` (`npm run migrate:up`), used by CI and local setup.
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
- The web app is served with a Content-Security-Policy (`vercel.json`).
- Rate limits: login 20 and registration 10 per address per 15 minutes; advisor 20 per account per 10 minutes. Counters are kept in the database (`rate_limits`), so all server instances share them; if the database is unreachable, each instance counts in memory.
- Login is also capped at 30 attempts per account per 15 minutes from any number of addresses, so spreading guesses across addresses does not help. Its owner can be held up by someone guessing at it, for at most 15 minutes after the guessing stops.
- Sessions are HS256 tokens valid for 7 days, each with its own id. Logging out records that id in `revoked_tokens`, so the token is refused everywhere, including copies; other sessions of the same account stay signed in.
- The session cookie is `SameSite=Lax` where the web app and API share an origin (Vercel) and `None` otherwise; `COOKIE_SAMESITE` overrides it.
- Behind a proxy, `TRUST_PROXY` sets the hop count (default 1 on Vercel).
- Database TLS certificates are verified only when `DB_CA_CERT` or `DB_SSL_REJECT_UNAUTHORIZED=true` is set; the server logs a warning otherwise.
- The advisor sends the question, recent chat and a financial summary to Google Gemini. The chat screen says so.
- Error reports go to Sentry only when `SENTRY_DSN` is set. `utils/error-report.ts` builds each one from the failing operation, the kind and code of the error, the app page and the code position. Messages, request data, accounts and addresses are never included, because error messages can quote what someone typed. Browser errors go through `POST /api/client-errors`, so the Content-Security-Policy stays closed. Identical server errors are sent once a minute, and each server instance sends at most 30 reports an hour.
- The Android app disables device backup, so the stored session is not copied off the phone.

---

## 7. API Reference

All routes are under `/api` and need a session, except `/api/auth/*`, `/api/client-errors` and `/api/health`. In the home-module routes, an `:id` that is not a whole number from 1 to 2147483647 is a 400.

| Area | Routes |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Transactions | `GET /transactions?type=&category_id=&from=&to=&search=&limit=&offset=`, `POST` (`type` `income`, `expense`, `borrowed`, `lent` or `repaid`; borrowed may give `debt_id` or `new_debt`, lent needs `loan_id` or `new_loan` `{name, due_date}`, repaid needs `loan_id`), `PUT /:id`, `DELETE /:id` |
| Budgets | `GET /budgets?date=` (the period holding that day), `POST` (upsert, `date`, `rollover`), `POST /budgets/copy` (`date`), `PUT /budgets/join` (`date`, `joined`: join that day's pay period with the next, or split it), `DELETE /:id`, `GET /budgets/suggest?income=`, `GET`/`PUT /budgets/allocation` |
| Bills | `GET /bills?item_type=&status=`, `POST`, `PUT /:id` (`remove_payment` with `status: "pending"`), `DELETE /:id`, `POST /:id/pay-or-buy` (`create_transaction`, `amount`, `date`, `wallet_id`, `category_id`, `description`) |
| Debts | `GET /debts`, `POST`, `PUT /:id`, `DELETE /:id`, `GET /debts/payoff?method=snowball\|avalanche&extra_payment=`, `POST /:id/pay` (`amount`, `date`, `wallet_id`, `category_id`, `description`) |
| Savings | `GET /savings`, `POST`, `PUT /:id` (`spend_from`: the day it becomes spending money, or null), `DELETE /:id`, `POST /:id/contribute` and `POST /:id/withdraw` (`amount`, `record_transaction`, `date`, `wallet_id`, `description`) |
| Wallets | `GET /wallets` (balances, total, not in a wallet, recent transfers), `POST`, `PUT /:id`, `DELETE /:id`, `POST /wallets/transfers`, `DELETE /wallets/transfers/:id` |
| Set aside | `GET /reserves`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /:id/spend` (`amount`, `date`, `category_id`, `wallet_id`, `description`) |
| Groceries | `GET /groceries`, `GET /groceries/suggestions`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /groceries/finish` (`log_expense`, `amount`) |
| Tasks | `GET /tasks?scope=open\|done` (subtasks nested), `POST` (`parent_id` makes a subtask), `PUT /:id`, `DELETE /:id` |
| Dishes | `GET /dishes`, `POST`, `PUT /:id` (`ingredients` replaces the list), `DELETE /:id`, `POST /:id/to-groceries` (`servings`) |
| Meals | `GET /meals?from=&to=` (62 days at most), `POST`, `PUT /:id`, `DELETE /:id`, `POST /meals/shopping-list` (`from`, `to`) |
| Notes | `GET /notes?q=`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /:id/attachments` (the raw file as `application/octet-stream`, with URL-encoded `X-File-Name` and `X-File-Type` headers), `GET`/`DELETE /:id/attachments/:attachmentId` |
| Money lent | `GET /lending`, `POST /lending` (`name`, `amount`, `due_date`: lent before records began, makes no entry), `PUT /lending/:id` (`name`, `due_date`, `untracked`, `forgiven`), `DELETE /lending/:id` (entries stay) |
| Budget planning | `GET /planner?date=` (the pay period holding that day), `POST /planner/items` (expected income), `PUT`/`DELETE /planner/items/:id`, `PUT /planner/excluded` (`month`, `source`, `ref_id`, `excluded`), `POST /planner/fill` (`date`, limits from usual spending; not used by the app now) |
| Categories | `GET /categories?type=`, `POST`, `PUT /:id`, `DELETE /:id?move_to=` |
| Dashboard | `GET /dashboard/summary` |
| Advisor | `POST /advisor/chat`, `GET`/`DELETE /advisor/history` |
| Account | `GET /account/export`, `POST /account/password` (`current_password`, `new_password`), `POST /account/logout-all`, `DELETE /account` (`password`), `PUT /account/paydays` (`days`, empty for calendar months). Password checks are limited to 10 per account per 15 minutes |
| Admin | `GET /admin/users`, `GET /admin/users/:id/overview` (logged, read-only) |
| Error reports | `POST /client-errors` (`type`, `page`, `frames`), 10 per address per 10 minutes and 100 a day in total |
| Health | `GET /health` |

---

## 8. Testing & CI

- `server/tests/` — API behavior with the database faked, including regression tests for the dates, payoff, payment, proxy and bootstrap fixes, and every home-module route (`home.test.ts`, `notes-planner.test.ts`).
- `server/scripts/smoke-db.cjs` — end-to-end flows on a real PostgreSQL database, including every home-module route, awkward text in array parameters, a forced overlap of two grocery merges, account isolation, and that deleting an account removes its data.
- `client/src/ts/**/*.test.ts` — router, calculator, savings math, sanitizer, dates, CSV, payoff, session transport and query strings.
- `client/src/ts/modules/` — demo-mode behavior across modules, a parity test that runs the server's grocery merge and the demo copy on the same input, page tests for Groceries, Tasks, Cookbook, Meal plan, Notes and Budget that render in happy-dom and click through them, and parity tests that run the server's Overview and budget planning math and the demo copies on the same input.
- `.github/workflows/ci.yml` — server, client and database jobs on Node 24.
- `.github/workflows/android.yml` — builds the APK on demand, and publishes it on `v*` tags.

The finance pages have no page tests yet.

To run the database test locally, point it at a throwaway database whose name ends in `_smoke`: `DB_NAME=oneharbor_smoke npm run build && npm run migrate:up && npm run test:db` in `server/`. Starting from an empty database without `migrate:up` tests the `init.ts` path instead.
