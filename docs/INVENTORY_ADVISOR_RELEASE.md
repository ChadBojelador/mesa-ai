# Inventory Advisor release guide

## Configuration order

All of these live in Planning → Inventory setup.

1. Add suppliers (Suppliers tab; it also lists ingredients that still need one).
2. Add ingredients with their normalized base unit.
3. Build every active menu item's complete recipe.
4. Record an initial physical count for each ingredient (Stock counts tab; wastage and deliveries are recorded there too).
5. Set par levels, unit cost, supplier, and lead time.
6. Add dated promotions, closures, holidays, or large orders (Promotions & closures tab).
7. Open Planning and resolve its setup warnings before relying on restock actions.

Every step has a tab under Planning → Inventory setup (Ingredients & recipes, Suppliers, Stock counts, Promotions & closures). Each "Setup needed" item on the Service plan links to the tab that fixes it. For development, seed 002 fills a small fixture and seed 005 completes the rest of the dev menu.

Planning is decision support only. It never places an order or changes stock.

## Development fixture and manual verification

After applying migrations through `20261127110000_inventory_recipe_replacement.sql`, run these in order in a development database:

1. `supabase/seed/001_dev_menu_and_tables.sql`
2. `supabase/seed/002_dev_inventory_advisor_fixture.sql`
3. `supabase/seed/005_dev_planning_setup.sql` (recipes for the rest of the menu, suppliers, par levels, today's counts). Its final `SELECT` should return three empty columns.
4. Optional: `supabase/seed/004_dev_order_history.sql` (16 weeks of sales for a confident forecast). Run it after 005, so the history gets consumption for every recipe.

Physical counts go stale after 7 days, so rerun seed 005 (or record counts in the Stock counts tab) to clear the "needs a physical count" warnings again.

Sign in as an admin and open Planning. Verify a 30-day plan, the fixture promotion and closure, prep CSV, purchase CSV, acknowledgement, and (through the API) a physical count. Temporarily remove a recipe only in a disposable database to confirm the setup warning appears.

## Production release gate

- Apply migrations in order and take a backup/PITR checkpoint first.
- Keep the feature owner/admin-only until recipe and count setup is sufficiently complete.
- Smoke-test `POST /api/ai/planning`, planning-event CRUD, acknowledgement, and both exports with an admin token. Confirm a non-admin receives `403`.
- Confirm that Planning remains usable with `GEMINI_API_KEY` removed: `meta.source` must become `fallback` and verified facts must still be present.
- Monitor planning latency, five-minute cache hit rate, setup-warning count, critical/high actions, acknowledgements, recipe coverage, recent-count coverage, and forecast-vs-actual gross profit after 30 days.

## Rollback

Disable access to the owner Planning subview if setup quality is unsafe. Do not delete adjustments or planning events; they are audit records. Schema rollback follows the commented manual rollback sections in the migrations.
