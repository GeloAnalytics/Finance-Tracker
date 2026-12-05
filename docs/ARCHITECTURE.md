# OneHarbor — Architecture

OneHarbor is a **modular monolith**: one deployable app (a TypeScript SPA and an Express API on one PostgreSQL database), organised into feature modules with enforced boundaries.

## Why not microservices

- The app is small, and several features need one atomic database transaction (finishing a shopping trip while recording its expense, paying a bill). Separate services would turn those into fragile multi-step calls.
- Hosting is a single Vercel function plus a database; Android reuses the same web client.
- Microservices would add network hops, separate deployments and versioning, with no gain at this size.

The modules are drawn so that this can change later without a rewrite (see [Growing](#growing)).

## Layout

```
server/src/
  modules/                 feature modules
    index.ts               mounts every module behind authentication
    groceries/             routes.ts  controller.ts  schemas.ts  service.ts  index.ts
    tasks/                 routes.ts  controller.ts  schemas.ts  index.ts
    cookbook/              routes.ts  controller.ts  schemas.ts  index.ts
    meals/                 routes.ts  controller.ts  schemas.ts  index.ts
  controllers/ routes/     the finance features (not yet moved into modules)
  middleware/ db/ utils/ validation/common.ts    shared core

client/src/ts/
  modules/
    registry-api.ts        every module's API calls, live and demo
    registry-routes.ts     every module's pages
    groceries/ tasks/ cookbook/ meals/
                           view.ts  api.ts  mock.ts  types.ts  utils.ts  index.ts
  views/ …                 the finance pages (not yet moved into modules)
  http.ts api.ts router.ts main.ts utils/ demo/    shared core
```

## Rules

1. **A module's public surface is its `index.ts`.** Another module may import `../groceries`, never `../groceries/service`. ESLint enforces this on both sides (`no-restricted-imports` in each `eslint.config`).
2. **Dependencies run one way.** Groceries ← cookbook ← meals. Tasks depends on nothing. A new dependency that closes a loop means the code belongs somewhere shared.
3. **A module owns its tables.** Groceries owns `grocery_items`, tasks owns `tasks`, cookbook owns `dishes` and `dish_ingredients`, meals owns `meal_plan_entries`. Every row has `user_id`, and every query filters on it.
4. **The shared core stays small:** authentication, validation helpers, the database connection, the HTTP client, the router and the UI toolkit. Nothing feature-specific goes in it.
5. **Demo mode keeps up.** Each module has a `mock.ts` that mirrors its server code and keeps its own data under `demoSection('<name>', seed)`. A mock returns copies, never its stored objects, so a page cannot change demo data by editing what it was given. Where the client copies server logic (grocery aisles and merging), `groceries/parity.test.ts` runs both on the same input.
6. **Ids in a path are checked before any query.** Each module router uses `router.param('id', validateIdParam)`.

**Known exception:** the meal plan reads the cookbook's tables directly in SQL (to show a dish's name and to total ingredients), because both live in one database. If the cookbook is ever extracted, replace those queries with a function exported from `cookbook/index.ts`.

## Adding a module

1. Server: create `server/src/modules/<name>/` with `routes`, `controller`, `schemas` and `index.ts`; add one line to `modules/index.ts`.
2. Database: a migration in `server/migrations/`, mirrored in `db/init.ts`.
3. Client: create `client/src/ts/modules/<name>/` with `view`, `api`, `mock`, `types` and `index.ts`; add one line each to `registry-api.ts` (live and mock) and `registry-routes.ts` (a `load` that imports the view, so the page downloads only when first opened).
4. Add the page link to the sidebar and the More sheet in `client/index.html`.
5. Tests: server API tests with the database faked, its flows in `scripts/smoke-db.cjs` (real PostgreSQL, including a second account that must see none of it), a client test for any logic in `utils.ts`, and a page test in happy-dom (`view.test.ts`, using `client/src/ts/test/dom.ts`).

## Scaling

**What already holds**
- The API keeps no per-user state in memory, so more instances can run behind a load balancer. The session is a signed token.
- Every list query is bounded: dishes 500, finished tasks 100, a meal-plan range 62 days, 100 ingredients per dish.
- Per-user indexes on every new table; the grocery history index is partial so it stays small.
- Finished grocery items are pruned after 180 days when a trip finishes, so history cannot grow without limit.
- Sending ingredients to the grocery list takes at most four statements however many there are (a lock, one read, one bulk update, one bulk insert), so a week's shopping list is one short transaction, not hundreds of round trips. The lock is per account (`pg_advisory_xact_lock`), so two overlapping adds cannot create the same line twice and different accounts never wait on each other.

- The first screen downloads only the shell, login and landing page (about 13 KB compressed). Each page, the dashboard's chart and the advisor's markdown renderer download when first opened, and the rest are fetched while the browser is idle. A tab left open across a deploy reloads once when a page's file has gone. Chart.js is imported per part (bar chart only), not through `chart.js/auto`.

**Known limits to watch**
- Rate-limit counters are in the `rate_limits` table, so every instance shares them, at the cost of one extra statement per login, registration or advisor message. If the database cannot be reached, each instance counts in memory until it can.
- The database pool is capped at 5 connections per instance. With many instances, put a pooler (such as PgBouncer or the host's pooler) in front of PostgreSQL.
- Lists that return everything for one user (grocery list, open tasks) have no paging. They are small per person; add paging if a single account ever holds thousands.

## Growing

- **More modules or developers:** follow the rules above; the lint rule keeps modules independent.
- **More traffic:** scale the API horizontally, add a connection pooler, then read replicas for the list endpoints.
- **A module that needs its own scaling or team:** it already has its own tables, API prefix and public interface. Move its folder and tables to a separate service, and have the other modules call it through the function in its `index.ts`. Do this only when there is a concrete need.
