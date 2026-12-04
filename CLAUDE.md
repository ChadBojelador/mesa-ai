# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

MESA-AI is a restaurant QR-ordering system with an owner analytics/AI dashboard: customers order from a table QR, the cashier scans the order QR and confirms payment, the kitchen moves paid orders through prep, and every order feeds owner analytics, Gemini-generated insights, and inventory planning. `README.md` is the project overview and setup guide, `docs/SCOPE.md` holds the original requirements and business rules, and `docs/` holds API, database, progress, and deployment notes.

Two independent npm packages, no workspace tooling: `server/` (Node + Express 5, ES modules, Supabase) and `client/` (React 19 + Vite, oxlint). The root `package.json` is not used for development. Install and run each package from its own directory.

## Commands

Server (`cd server`):

```bash
npm run dev             # nodemon src/index.js, port 5000 by default
npm start
npm test                # every unit test, no Supabase needed
npm run test:db         # checks the Supabase connection
npm run test:critical   # order rules only
```

Server unit tests use `node:test`. Most of them import `src/config/server-config.js`, which throws at import time unless the Supabase variables are set. `tests/setup-env.js` fills in placeholders, so load it with `--import` when running a single file. Add new unit test files to the `test` script in `package.json`.

```bash
node --test --import ./tests/setup-env.js tests/inventory.test.js
node --test --import ./tests/setup-env.js --test-name-pattern="stock ledger" tests/inventory.test.js   # a single test
```

`tests/menu.test.js`, `tests/staff.test.js` and `tests/tables.test.js` are not unit tests. They are scripts (`node tests/menu.test.js`) that call a running server at `API_URL` (default `http://localhost:5000/api`), sign in with the staff accounts named in `TEST_ADMIN_EMAIL`/`TEST_ADMIN_PASSWORD`/`TEST_CASHIER_EMAIL`/`TEST_CASHIER_PASSWORD`, and change real Supabase data. Never commit staff passwords or PINs; the repository is public. `server/requests/*.http` are REST Client files for manual API testing.

Client (`cd client`):

```bash
npm run dev       # Vite, http://localhost:5173
npm run build
npm run lint      # oxlint (.oxlintrc.json: react + oxc plugins)
node --test tests/analytics.test.mjs
```

## Environment

Server (`server/.env`, loaded with dotenv): `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`), `SUPABASE_PUBLISHABLE_KEY` (or legacy `SUPABASE_ANON_KEY`) are required. Optional: `PORT`, `CLIENT_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-2.5-flash`), `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`, `none` disables), `AI_BACKUP_API_KEY`/`AI_BACKUP_BASE_URL`/`AI_BACKUP_MODEL` (OpenAI-compatible backup, OpenRouter by default; a comma-separated model list becomes OpenRouter's fallback list), `AI_BACKUP_TIMEOUT_MS` (20000), `AI_MAX_CONCURRENCY` (8), `AI_REQUEST_TIMEOUT_MS` (12000), `AI_DAILY_TOKEN_BUDGET` (0 = unlimited), `ORDER_EXPIRY_MINUTES` (default 20), `DATABASE_URL`, `ERROR_MONITOR_WEBHOOK_URL`. `server/.env.example` and `client/.env.example` list every variable. With `NODE_ENV=production`, startup refuses a `CLIENT_URL` that is not HTTPS. CORS allows any `http://localhost:*` origin plus `CLIENT_URL`.

Client: `VITE_API_URL` (default `http://localhost:5000`), plus optional `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` used only to subscribe to Realtime events (without them the screens poll). The secret key and the Gemini key must never reach the client. All reads and writes go through the Express API.

## Architecture

### Server

- `src/index.js` mounts each module's router under `/api/...`, then `notFoundHandler` and `errorHandler`. A new module router must be added there. After `listen` it starts `jobs/expire-unpaid-orders.job.js`, which calls `expire_unpaid_orders()` every minute.
- Each feature lives in `src/modules/<name>/` as `<name>.routes.js` (routing plus `authenticate`/`requireRoles` guards), `<name>.controller.js` (HTTP handlers that pass errors to `next`), `<name>.service.js` (Supabase queries and business logic), and optionally `<name>.validators.js` (pure input validation). Pure functions in services and validators are what the unit tests import.
- `src/config/supabase.js` exports two clients: `supabase` (secret key, bypasses RLS, used for all data access and token verification) and `supabaseAuth` (publishable key, used only for `signInWithPassword` and `refreshSession`).
- Auth: `middleware/auth.js` `authenticate` verifies the Supabase Bearer token, loads the active `staff_profiles` row, and sets `req.auth = { accessToken, user, staff: { id, fullName, role, photoUrl } }`. `requireRoles("admin", ...)` gates routes after it. The roles are admin (owner), cashier, and kitchen. Only login and refresh are public; PIN switching and the staff switcher list need a signed-in terminal.
- Errors: throw `createAuthError(statusCode, code, message)` from `lib/errors.js` (it is the generic app-error helper despite its name; `error.details` is passed through). `errorHandler` returns `{ error: { code, message, details? } }` and hides messages for 500s. The client reads `payload.error.message`.
- `SECURITY DEFINER` functions must `REVOKE ... FROM PUBLIC, anon, authenticated` by name and `GRANT EXECUTE ... TO service_role`; Supabase grants public-schema functions to `anon` and `authenticated` directly.
- Order lifecycle rules live in Postgres RPC functions called through `supabase.rpc(...)`: `create_order`, `confirm_order_payment`, `transition_order_status`, `expire_unpaid_orders`, `replace_menu_item_recipe`, `verify_staff_pin`, `set_staff_pin`. `lib/order-rules.js` mirrors those rules in JS for tests and guards. Keep the two in sync: payment status is separate from order status, unpaid orders never reach the kitchen, totals and prices come from the server, and price and cost are copied onto `order_items` at order time.
- AI: `modules/ai/gemini.client.js` wraps the Gemini REST API and `openai-compatible.client.js` wraps the backup provider. `llm.router.js` tries them in the order `ai.providers.js` builds, with failover, per-provider cooldowns on rate limits and repeated timeouts, a concurrency cap, and an optional daily token budget; `GET /api/ai/status` reports its health. `ai.service.js` is built with `createAiService({ llm })` dependency injection so tests can pass fakes, and exports the default `aiService`. The backend computes every number (snapshots, anomaly flags, baseline forecasts) and Gemini only explains them, with deterministic fallbacks when the model fails or returns invalid JSON. Responses keep data and AI interpretation separate. Say "gross profit"/"gross margin", never "net profit". `sourceMode: "preview"` serves built-in demo snapshots instead of live data.
- Inventory planning: `ai/planning.service.js` combines `inventory/paid-sales.service.js` (paid sales to recipe consumption), `inventory/inventory.service.js` (stock ledger from counts and adjustments), and `advisor/planning-events.service.js` (closures and promotions as demand adjustments). Planning only accepts the `Asia/Manila` timezone in v1.

### Client

- There is no router library. `App.jsx` matches `/t/:tableCode` (customer, no login, outside `AuthProvider`) and switches between `/login`, `/owner` (admin), `/cashier` (admin, cashier) and `/kitchen` (admin, kitchen) with `window.history`. Each workspace is lazy-loaded from its `features/<role>/` folder. Unknown paths show the login page.
- Auth state is in `context/AuthContext.jsx` (accessed through `useAuth`). `features/auth/authClient.js` stores the session in localStorage or sessionStorage ("remember device"), enforces a 6-hour shift limit, refreshes tokens behind one shared in-flight lock, and handles PIN lock and unlock.
- API calls go through `shared/api/apiClient.js` `createApiClient('/api/<module>')`, which delegates to `authClient.request` so every call shares the same token refresh. Add new API helpers there instead of calling `fetch` directly.
- Charts use Recharts (`features/owner/components/charts/`). Live updates use Supabase Realtime through `shared/realtime/` (staff screens) and `features/customer/trackingRealtime.js` (customer broadcast topic).
- oxlint runs with the browser environment and `no-undef` on, which catches undefined identifiers in JSX.

### Database (`supabase/`)

- Migrations are plain SQL named `YYYYMMDDHHMMSS_description.sql`, applied by hand in the Supabase SQL Editor in filename order. Never edit an existing migration; add a later one. Each migration needs header comments and a manual rollback block, and must be logged in `docs/DATABASE.md` (status Pending until applied).
- Seeds in `supabase/seed/` are DEV only and safe to re-run. `tests/planning-fixture.test.js` checks the contents of seed 002, so update it when you change that fixture.

## Team conventions

`docs/OWNERSHIP.md` assigns folders to team members. `client/src/shared`, `server/src/middleware`, `server/src/config` and `supabase/migrations` are shared and are changed by pull request only. When endpoints or tables change, update `docs/API.md` and `docs/DATABASE.md`.
