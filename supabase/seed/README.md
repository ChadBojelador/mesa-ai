# Seed Data

Seed files must never run against production data.

| Seed file | Purpose | Safe to re-run |
| --- | --- | --- |
| `001_dev_menu_and_tables.sql` | Development seed for menu categories, menu items, and ten dining tables. Applied on 2026-11-22: 4 categories, 13 menu items, 10 tables. | Yes |
| `002_dev_inventory_advisor_fixture.sql` | DEV-only suppliers, ingredients, recipes, counts, wastage, paid sales history, and planning events. Run after seed 001 and migrations 11–12. | Yes |
| `003_dev_staff_photos.sql` | DEV-only profile photos for the demo admin (Bojelador), cashier and kitchen accounts. The images live in `client/public/staff-photos/`. Run after migration `20261130110000_staff_photos.sql`. | Yes |
| `004_dev_order_history.sql` | DEV-only 16 weeks of order history (about 4,700 orders, `HIS-` refs) with payments, kitchen times, recipe consumption, and supplier deliveries for the seed 002 ingredients. Run after seeds 001 and 002, and after 005 if you use it, so history gets consumption for every recipe. Close cashier and kitchen screens first (it emits Realtime events). Rollback is at the bottom of the file. | Yes (adds only missing days) |
| `005_dev_planning_setup.sql` | DEV-only completion of the Inventory Advisor setup: 3 more suppliers (and one for Cooking oil), 22 ingredients with par levels, placeholder recipes for every active menu item seed 002 does not cover, and today's physical count for every active ingredient. Clears Planning's "Setup needed" list. Run after seed 002 and before 004 if you use it. Rerun weekly to refresh the counts. Rollback is at the bottom of the file. | Yes (one count per ingredient per day) |
