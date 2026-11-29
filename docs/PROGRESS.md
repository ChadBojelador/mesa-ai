# MESA-AI Progress

**Last updated:** 2026-11-30

Every role's screens are built: customer ordering and live tracking, cashier POS, kitchen display, and the owner workspace (dashboard, reports, menu, tables, staff, AI Advisor, Planning). None of it has had a full end-to-end run against the live Supabase project yet. Remaining work is listed under Next Up; the 2026-11-29 audit has the full list.

## Summary

| Area | Status |
| --- | --- |
| Setup | Done |
| Database | Done |
| Ordering API | Done |
| Customer UI | Done (unverified against live DB) |
| Cashier POS | Done except cancel and printed receipt (unverified against live DB) |
| Online payment gateway | Not done (Phase 2). Payment is counter-only: cash or GCash, confirmed by the cashier |
| Kitchen Display | Done (unverified against live DB) |
| Order tracking | Done (live broadcast unverified) |
| Unpaid order expiry | Done (server job every minute) |
| Analytics functions | Done |
| Auth and management (Dev 2) | Done |
| Dashboard and AI (Dev 2) | Done (Planning setup screens partial) |
| QA and seed scenarios (Member 3) | In progress |
| Deployment | Not started |
| Documentation and presentation | In progress |

## Developer 1 Checklist

- [x] Folder structure and repo setup
- [x] Supabase setup and connection
- [x] Database migrations (see `docs/DATABASE.md` for each one's status)
- [x] Dev seed (menu and tables)
- [x] Order API: POST `/api/orders`, GET menu, GET table, GET order by ref
- [x] Customer menu and cart UI
- [x] Order confirmation page with order QR
- [x] Cashier API and POS (scan QR, cash and GCash, handling time)
- [x] Supabase Realtime and Kitchen Display
- [x] Customer order tracking (live)
- [x] Auto-expire unpaid orders job
- [ ] Cashier cancel of an unpaid order
- [ ] Printable receipt
- [ ] Online payment gateway (e.g. PayMongo): not done, Phase 2. Payment is counter-only for this release
- [x] Analytics functions (sales, gross profit, peak hours, cashier metrics, kitchen performance)
- [x] Estimated wait time
- [ ] Polish: add-on suggestions (optional)

## Developer 2 Checklist — Management, Dashboard & AI

### Authentication and role permissions — In progress

- [x] Define the Supabase Auth login and session flow.
- [x] Add `POST /api/auth/login` for staff sign-in and `GET /api/auth/me` for current-user lookup.
- [x] Add Bearer-token authentication middleware that loads the linked active `staff_profiles` record.
- [x] Add reusable role guards for `admin`, `cashier`, and `kitchen`.
- [x] Build the staff login UI and protected client routes.
- [x] Apply the role guard to the current staff-only route; future staff modules must add their role policy as they are implemented.
- [x] Verify live sign-in and authorization paths with configured Supabase credentials.
- [ ] UI finalization (in progress).

### Management pages and APIs — Done

- [x] Menu management: category and item CRUD, availability toggles, soft deactivation, and admin UI.
- [x] Table management: table CRUD, active state, customer QR URLs, and print-friendly QR output.
- [x] Staff management: provision users, assign roles, activate/deactivate accounts, and prevent removal of the last active admin.

### Owner dashboard and reports — Done

- [x] Owner dashboard: date filters, KPI cards, sales/peak-hour charts, top items, recent orders, and responsive states.
- [x] Analytics and reports UI: comparisons, menu engineering, performance views, filters, exports, empty/error states.
- [x] Consume Dev 1 analytics APIs; do not duplicate analytics calculations in Dev 2 code. _(Live API available as of 2026-11-29; preview fixtures still available via toggle.)_
- [x] Use only **gross profit** and **gross margin** terminology.

### Gemini and AI features — Done

- [x] Gemini server integration using `GEMINI_API_KEY`; never expose the key to the client.
- [x] Daily briefing and anomaly alerts with verified backend metrics and a demo fallback.
- [x] Forecast and recommendation UI backed by analytics data; AI explains results but does not automatically modify records.
- [x] Owner-only AI Q&A with bounded follow-up context and a clear separation of facts from interpretation.

### Dev 2 Branch Plan

- [x] `feature/dev2-auth-rbac`
- [x] `feature/dev2-menu-management`
- [x] `feature/dev2-table-management`
- [x] `feature/dev2-staff-management`
- [x] `feature/dev2-owner-dashboard` (includes analytics & reports UI)
- [x] `feature/dev2-ai` (combines Gemini integration, daily insights, forecast & recommendations, and AI Q&A)

## Next Up

1. Rotate the staff passwords and PINs that were committed in the old `docs/STAFF_CREDENTIALS.md`.
2. Apply migration `20261201100000_revoke_public_execute_on_definer_functions.sql`, then run `supabase/checks/migration_status.sql` and update `docs/DATABASE.md`.
3. Cashier cancel for unpaid orders.
4. Live end-to-end run on a phone and tablet against the real project.
5. Planning setup screens for suppliers, stock counts and planning events.

## Key Dates

- Project period: December 1-5, 2026
- Google Sheet submission: December 5, 2026

## Changelog

### 2026-11-30

- Security: `GET /api/auth/staff` and `POST /api/auth/pin-switch` now require a signed-in terminal, and a switch must name the staff member, so wrong PINs always count toward that account's lockout.
- Security: migration `20261201100000` revokes `anon`/`authenticated` execute on the PIN and recipe `SECURITY DEFINER` functions. Staff passwords and PINs were removed from the docs and the live API scripts, which now read them from `TEST_*` environment variables.
- Unpaid orders now expire every minute from a server job, and before a customer's order lookup.
- Fixed the Planning "Setup needed" links (they threw a `ReferenceError`) and turned on oxlint `no-undef`.
- Owner analytics errors no longer say the endpoints are "pending Dev 1 integration".
- `npm test` in `server/` runs every unit test without Supabase credentials.
- Docs: added `docs/SCOPE.md` (the original specification) and `.env.example` files, auth and management endpoints in `docs/API.md`, and a corrected migration log; removed `docs/STAFF_CREDENTIALS.md` and the Vite template `client/README.md`.

### 2026-11-29

- Added the cashier POS at `/cashier`: handheld-scanner or camera QR scan (BarcodeDetector with a jsQR fallback), pending payment queue, cash with quick tender and change, GCash reference, receipt with handling time.
- Added the kitchen display at `/kitchen`: New, Preparing and Ready columns, time since payment, late flag after 15 minutes, one-tap status moves, optional chime for new paid orders.
- Added `GET /api/payments/pending`, `GET /api/payments/orders/:orderRef` and `GET /api/kitchen/orders`; payments now record `scanned_at` and `handling_seconds` and return change given.
- Added migration `20261129100000_cashier_kitchen_realtime.sql`: new `confirm_order_payment` signature, execute revoked from anon/authenticated on the payment and status RPCs, active-staff SELECT policy and realtime publication for `orders`.
- Login now opens the signed-in role's station (admin to `/owner`, cashier to `/cashier`, kitchen to `/kitchen`).
- Verified: server unit tests (`node --test tests/staff-orders.test.js tests/critical-rules.test.js`, 9/9), client `vite build` and `oxlint` on new files, and a browser run against a mocked API. Not yet run against the live Supabase project.
- Implemented the five admin-only analytics endpoints (`/api/analytics/summary`, `/trends`, `/menu-engineering`, `/performance`, `/recent-orders`) over real Supabase order data, matching the contract in `docs/API.md`. The owner dashboard and Analytics & Reports tabs now load live data by default.
- Connected the AI Advisor (`/api/ai/briefing`, `/forecast`, `/qna`) to live analytics, so Live mode no longer returns `501 ANALYTICS_NOT_READY`.
- Added `server/tests/analytics.test.js` (10 tests with fixture data and a stubbed Supabase client).
- Added `supabase/checks/migration_status.sql`, a read-only query that shows which post-11-22 migrations are applied. Ran it on 2026-11-29: all 7 later migrations are applied, so all 14 are now marked Applied in `docs/DATABASE.md`.

### 2026-11-27

- Completed the Inventory Advisor foundation: inventory ledger, paid-sales recipe consumption, planning events, deterministic planning, protected exports/acknowledgements, safe Gemini interpretation fallback, and Owner Planning/setup workspace.
- Added `002_dev_inventory_advisor_fixture.sql`, a repeatable DEV-only fixture with suppliers, ingredients, recipes, physical counts, wastage, 12 weeks of paid history, and promotion/closure events.
- Added `docs/INVENTORY_ADVISOR_RELEASE.md` with setup order, manual verification, production gate, and monitoring guidance.

- Combined all planned AI work into `feature/dev2-ai` and documented the API contracts in `docs/API.md`.
- Implemented the server-only Gemini REST client (`server/src/modules/ai/gemini.client.js`) using `GEMINI_API_KEY` and configurable `GEMINI_MODEL` (`gemini-2.5-flash` default) with `12s` timeout and JSON fence cleanup.
- Implemented `/api/ai` endpoints (`GET /status`, `POST /briefing`, `POST /forecast`, `POST /qna`) in `server/src/modules/ai/` with `admin` RBAC, per-staff rate limiting (30 req/min), bounded TTL + in-flight deduplication cache, backend anomaly/forecast math, Q&A bounds, and deterministic fallbacks.
- Added `client/src/shared/api/aiApi.js` and the `06 · AI Advisor` tab (`client/src/features/owner/components/AiAdvisor.jsx`) with `Verified Backend Metrics` vs `AI Interpretation` separation, `Gemini Live` / `Fallback Mode` badges, `Preview` fixture support, and bounded Q&A.
- Verified backend unit tests (`node --test tests/ai.test.js`: 9/9 passed), client production build (`vite build`), and linter (`oxlint`: 0 warnings, 0 errors).

### 2026-11-22

- Created and applied seven Supabase migrations, including the atomic `create_order` RPC.
- Applied the development seed: 4 categories, 13 menu items, and 10 dining tables.
- Added and tested the customer menu, table lookup, create-order, idempotent repeat, validation, and order lookup API endpoints.
- Added API, database, seed, and repository progress documentation.

### 2026-11-25

- Implemented and verified Menu Management APIs (`/api/menu/categories`, `/api/menu/items`) with admin RBAC, category CRUD/status/removal protection (`409 CATEGORY_IN_USE`), item CRUD, availability toggling (`PATCH /api/menu/items/:id/availability`), and soft deactivation/restoration (`PATCH /api/menu/items/:id/status`).
- Built the Owner `02 · Menu Atelier` UI (`MenuManagement`, `CategoryModal`, `MenuItemModal`) with category filtering, Active/Archived segmented views, search, margin calculation, stock toggles, and category removal confirmation.
- Added automated Menu Management API tests with live-DB cleanup in `server/tests/menu.test.js`.
- Implemented and verified Staff Management APIs (`/api/staff`) with admin RBAC, Supabase Auth user provisioning, role/PIN/password updates, active-state toggling, and last active admin deactivation/demotion protection.
- Built the Owner `04 · Staff Roster` UI (`StaffManagement`, `StaffModal`) with role/status filtering, PIN management, and sole-admin UI safeguards.
- Added automated Staff Management API tests in `server/tests/staff.test.js`.
- Implemented and verified Table Management APIs (`/api/tables`) with admin RBAC, alphanumeric code validation, duplicate rejection, and active-state toggling.
- Built the Owner `03 · Table Suite` UI (`TableManagement`, `TableModal`, `PrintTableQrModal`) with local vector SVG QR generation (`qrcode`) and print-ready table tent cards.
- Added automated Table Management API tests in `server/tests/tables.test.js`.

### 2026-11-25 (continued)

- Implemented the Owner Executive Dashboard (`01 · Overview`) with 4 KPI cards (Gross Sales, Gross Profit, Gross Margin, AOV), Recharts sales trend (Area + Line) and peak hours (Bar) charts, top 5 items table, and 8 recent orders table.
- Added `05 · Analytics & Reports` tab with three sub-views: Comparisons & Mix (delta matrix, comparison chart, payment breakdown, order outcomes, paginated orders audit), Menu Engineering (quadrant scatter chart, sortable table, CSV export), and Floor & Kitchen Performance (cashier KPIs, per-cashier table, kitchen pipeline, table performance).
- Built shared `AnalyticsToolbar` with date presets (Today/7D/30D/This Month/Custom), custom date inputs, category and payment method filters, compare toggle, refresh, and Live/Preview source toggle.
- Refactored station session/PIN settings from inline Overview into dismissible `StationSettingsModal`.
- Added analytics API client (`analyticsApi.js`), display formatters (`analyticsFormatters.js`), RFC-4180 CSV export with formula injection protection (`csvExport.js`), and static preview fixtures (`analyticsPreviewData.js`).
- Added `@media print` editorial report styles scoped to `.analytics-print-report` without breaking existing tent card print styles.
- Documented the proposed Analytics API contract (5 endpoints) in `docs/API.md`.
- Zero analytics calculations in client code — all KPIs, deltas, quadrant classifications, and benchmarks come from backend (or preview fixtures).
- Exclusively uses "Gross Profit" and "Gross Margin" terminology throughout.

### 2026-11-24

- Added the Dev 2 Management, Dashboard, and AI checklist and branch plan.
- Implemented and verified the server authentication foundation: Supabase login, current-user lookup, active-staff validation, token refresh, and reusable role guards.
- Implemented the 6-Hour Shift POS Lifecycle: hard 6-hour shift expiration, proactive token refresh interceptor, and 10-minute inactivity auto-lock screen.
- Implemented Quick PIN-based Staff Switching (`/api/auth/pin-switch`) with 4-digit tactile touch numpad UI.
- Provisioned and verified active staff accounts (`Admin`, `Cashier`, `Kitchen Staff`) in Supabase Auth and `staff_profiles`.
- Documented the shift, lock and PIN workflow (now in the Staff authentication section of `docs/API.md`).
- Redesigned the UI and established project-wide Modern Monochrome Luxury Editorial design standards in `docs/DESIGN_SYSTEM.md`.

## How to Update This File

Update the date, tick only completed task checkboxes, and add a dated changelog line whenever a task finishes. Keep unverified work as `Unverified` rather than guessing its status.
