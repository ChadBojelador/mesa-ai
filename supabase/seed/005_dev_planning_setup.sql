/*
seed: 005_dev_planning_setup.sql
purpose: DEV ONLY. Completes the Inventory Advisor setup so Planning's
         "Setup needed" list is empty on the dev menu:
         - three more suppliers, and a supplier for Cooking oil;
         - 22 more ingredients with base unit, opening stock, par level,
           unit cost, supplier and lead time;
         - a recipe for every active menu item that seed 002 does not cover
           (Beef Tapa, Burger Steak Meal, Taiwanese noodles / Pancit Canton,
           French Fries, Iced Latte, Iced Tea, Mango Shake, Bottled Water,
           Halo-halo, Leche Flan, Amoretto Sour, Pina Colada);
         - a physical count today for every active ingredient.
         Recipe quantities and costs are realistic PLACEHOLDERS, not the
         restaurant's real recipes. Replace them in Planning -> Inventory setup
         before relying on purchase quantities.
depends on: seed 001 (menu), seed 002 (suppliers, the four base ingredients
            and their recipes), migrations 20261127100000 and 20261127110000.
            Run BEFORE seed 004 if you use it. 004 writes consumption only for
            recipes that exist when it runs and never revisits days it already
            seeded, so running 005 afterwards leaves the history of these
            items without rice and oil consumption.
safe to re-run: yes. Fixed ids; suppliers, ingredients and recipes are upserted
            (created_at is kept, so earlier sales never count against the new
            stock). Counts use one id per ingredient per Manila day, so running
            it again on a later day records a fresh count.
notes:      The counts record a zero difference, meaning "the shelf matches the
            calculated stock". Record real counts in Planning -> Inventory setup
            -> Stock counts.
            Menu items are matched by name (case and Unicode normalised), so a
            renamed or missing item is skipped. The final SELECT lists anything
            Planning would still flag.
never run on production data.
*/

BEGIN;

-- Suppliers -----------------------------------------------------------------
INSERT INTO public.suppliers (id, name, contact_name, phone, email, is_active)
VALUES
  ('a2000000-0000-4000-8000-000000000001', 'MESA Meat & Frozen', 'Carlo Reyes', '09170000003', 'orders@mesameat.test', true),
  ('a2000000-0000-4000-8000-000000000002', 'MESA Fresh Produce & Dairy', 'Liza Mendoza', '09170000004', 'orders@mesaproduce.test', true),
  ('a2000000-0000-4000-8000-000000000003', 'MESA Beverage & Bar Supply', 'Paolo Garcia', '09170000005', 'orders@mesabar.test', true)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, contact_name = EXCLUDED.contact_name, phone = EXCLUDED.phone, email = EXCLUDED.email, is_active = EXCLUDED.is_active;

-- Seed 002 left Cooking oil without a supplier on purpose; give it one here.
UPDATE public.ingredients
SET supplier_id = 'a1000000-0000-4000-8000-000000000002', lead_time_days = 2
WHERE id = 'b1000000-0000-4000-8000-000000000004';

-- Ingredients ---------------------------------------------------------------
-- unit_cost is PHP per base unit (2 decimals in the schema).
INSERT INTO public.ingredients (id, name, base_unit, on_hand_quantity, par_level_quantity, unit_cost, supplier_id, lead_time_days, is_active)
VALUES
  ('b2000000-0000-4000-8000-000000000001', 'Marinated beef tapa',    'g',     6000,  2500, 0.45,  'a2000000-0000-4000-8000-000000000001', 2, true),
  ('b2000000-0000-4000-8000-000000000002', 'Beef burger patty',      'piece', 60,    24,   18.00, 'a2000000-0000-4000-8000-000000000001', 2, true),
  ('b2000000-0000-4000-8000-000000000003', 'Mushroom gravy',         'ml',    4000,  1500, 0.08,  'a1000000-0000-4000-8000-000000000002', 2, true),
  ('b2000000-0000-4000-8000-000000000004', 'Egg noodles',            'g',     5000,  2000, 0.12,  'a1000000-0000-4000-8000-000000000002', 3, true),
  ('b2000000-0000-4000-8000-000000000005', 'Mixed vegetables',       'g',     4000,  1500, 0.10,  'a2000000-0000-4000-8000-000000000002', 1, true),
  ('b2000000-0000-4000-8000-000000000006', 'Frozen potato fries',    'g',     8000,  3000, 0.15,  'a2000000-0000-4000-8000-000000000001', 2, true),
  ('b2000000-0000-4000-8000-000000000007', 'Coffee beans',           'g',     1500,  500,  1.20,  'a2000000-0000-4000-8000-000000000003', 3, true),
  ('b2000000-0000-4000-8000-000000000008', 'Fresh milk',             'ml',    8000,  3000, 0.06,  'a2000000-0000-4000-8000-000000000002', 1, true),
  ('b2000000-0000-4000-8000-000000000009', 'Iced tea concentrate',   'ml',    3000,  1000, 0.05,  'a2000000-0000-4000-8000-000000000003', 3, true),
  ('b2000000-0000-4000-8000-000000000010', 'Ripe mango',             'g',     5000,  2000, 0.14,  'a2000000-0000-4000-8000-000000000002', 1, true),
  ('b2000000-0000-4000-8000-000000000011', 'Bottled water (500 ml)', 'piece', 96,    48,   12.00, 'a2000000-0000-4000-8000-000000000003', 3, true),
  ('b2000000-0000-4000-8000-000000000012', 'Halo-halo toppings mix', 'g',     4000,  1500, 0.20,  'a1000000-0000-4000-8000-000000000002', 3, true),
  ('b2000000-0000-4000-8000-000000000013', 'Evaporated milk',        'ml',    4000,  1500, 0.10,  'a1000000-0000-4000-8000-000000000002', 3, true),
  ('b2000000-0000-4000-8000-000000000014', 'Condensed milk',         'ml',    3000,  1000, 0.12,  'a1000000-0000-4000-8000-000000000002', 3, true),
  ('b2000000-0000-4000-8000-000000000015', 'Eggs',                   'piece', 90,    30,   9.00,  'a2000000-0000-4000-8000-000000000002', 1, true),
  ('b2000000-0000-4000-8000-000000000016', 'White sugar',            'g',     5000,  2000, 0.07,  'a1000000-0000-4000-8000-000000000002', 3, true),
  ('b2000000-0000-4000-8000-000000000017', 'Shaved ice',             'g',     20000, 8000, 0.01,  'a2000000-0000-4000-8000-000000000003', 1, true),
  ('b2000000-0000-4000-8000-000000000018', 'Amaretto liqueur',       'ml',    2100,  700,  3.00,  'a2000000-0000-4000-8000-000000000003', 5, true),
  ('b2000000-0000-4000-8000-000000000019', 'Lemon juice',            'ml',    1500,  500,  0.30,  'a2000000-0000-4000-8000-000000000002', 1, true),
  ('b2000000-0000-4000-8000-000000000020', 'White rum',              'ml',    2100,  700,  2.00,  'a2000000-0000-4000-8000-000000000003', 5, true),
  ('b2000000-0000-4000-8000-000000000021', 'Pineapple juice',        'ml',    3000,  1000, 0.15,  'a2000000-0000-4000-8000-000000000003', 3, true),
  ('b2000000-0000-4000-8000-000000000022', 'Coconut cream',          'ml',    1500,  500,  0.25,  'a1000000-0000-4000-8000-000000000002', 3, true)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, base_unit = EXCLUDED.base_unit, on_hand_quantity = EXCLUDED.on_hand_quantity, par_level_quantity = EXCLUDED.par_level_quantity, unit_cost = EXCLUDED.unit_cost, supplier_id = EXCLUDED.supplier_id, lead_time_days = EXCLUDED.lead_time_days, is_active = EXCLUDED.is_active;

-- Recipes -------------------------------------------------------------------
-- Quantities are per serving, in each ingredient's base unit.
-- Steamed rice (b1..02) and Cooking oil (b1..04) come from seed 002.
INSERT INTO public.menu_item_recipes (menu_item_id, ingredient_id, quantity_per_serving)
SELECT item.id, recipe.ingredient_id, recipe.quantity_per_serving
FROM (VALUES
  ('Beef Tapa',          'b2000000-0000-4000-8000-000000000001'::uuid, 150::numeric),
  ('Beef Tapa',          'b1000000-0000-4000-8000-000000000002'::uuid, 200::numeric),
  ('Beef Tapa',          'b2000000-0000-4000-8000-000000000015'::uuid, 1::numeric),
  ('Beef Tapa',          'b1000000-0000-4000-8000-000000000004'::uuid, 15::numeric),
  ('Burger Steak Meal',  'b2000000-0000-4000-8000-000000000002'::uuid, 2::numeric),
  ('Burger Steak Meal',  'b2000000-0000-4000-8000-000000000003'::uuid, 80::numeric),
  ('Burger Steak Meal',  'b1000000-0000-4000-8000-000000000002'::uuid, 200::numeric),
  -- Seed 001 calls this item Pancit Canton; the dev menu renamed it. Whichever exists matches.
  ('Taiwanese noodles',  'b2000000-0000-4000-8000-000000000004'::uuid, 120::numeric),
  ('Taiwanese noodles',  'b2000000-0000-4000-8000-000000000005'::uuid, 100::numeric),
  ('Taiwanese noodles',  'b1000000-0000-4000-8000-000000000004'::uuid, 15::numeric),
  ('Pancit Canton',      'b2000000-0000-4000-8000-000000000004'::uuid, 120::numeric),
  ('Pancit Canton',      'b2000000-0000-4000-8000-000000000005'::uuid, 100::numeric),
  ('Pancit Canton',      'b1000000-0000-4000-8000-000000000004'::uuid, 15::numeric),
  ('French Fries',       'b2000000-0000-4000-8000-000000000006'::uuid, 150::numeric),
  ('French Fries',       'b1000000-0000-4000-8000-000000000004'::uuid, 20::numeric),
  ('Iced Latte',         'b2000000-0000-4000-8000-000000000007'::uuid, 18::numeric),
  ('Iced Latte',         'b2000000-0000-4000-8000-000000000008'::uuid, 150::numeric),
  ('Iced Latte',         'b2000000-0000-4000-8000-000000000017'::uuid, 150::numeric),
  ('Iced Tea',           'b2000000-0000-4000-8000-000000000009'::uuid, 60::numeric),
  ('Iced Tea',           'b2000000-0000-4000-8000-000000000016'::uuid, 20::numeric),
  ('Iced Tea',           'b2000000-0000-4000-8000-000000000017'::uuid, 200::numeric),
  ('Mango Shake',        'b2000000-0000-4000-8000-000000000010'::uuid, 200::numeric),
  ('Mango Shake',        'b2000000-0000-4000-8000-000000000008'::uuid, 60::numeric),
  ('Mango Shake',        'b2000000-0000-4000-8000-000000000016'::uuid, 15::numeric),
  ('Mango Shake',        'b2000000-0000-4000-8000-000000000017'::uuid, 150::numeric),
  ('Bottled Water',      'b2000000-0000-4000-8000-000000000011'::uuid, 1::numeric),
  ('Halo-halo',          'b2000000-0000-4000-8000-000000000012'::uuid, 150::numeric),
  ('Halo-halo',          'b2000000-0000-4000-8000-000000000013'::uuid, 60::numeric),
  ('Halo-halo',          'b2000000-0000-4000-8000-000000000016'::uuid, 10::numeric),
  ('Halo-halo',          'b2000000-0000-4000-8000-000000000017'::uuid, 200::numeric),
  ('Leche Flan',         'b2000000-0000-4000-8000-000000000015'::uuid, 1.5::numeric),
  ('Leche Flan',         'b2000000-0000-4000-8000-000000000014'::uuid, 60::numeric),
  ('Leche Flan',         'b2000000-0000-4000-8000-000000000013'::uuid, 40::numeric),
  ('Leche Flan',         'b2000000-0000-4000-8000-000000000016'::uuid, 20::numeric),
  ('Amoretto Sour',      'b2000000-0000-4000-8000-000000000018'::uuid, 60::numeric),
  ('Amoretto Sour',      'b2000000-0000-4000-8000-000000000019'::uuid, 30::numeric),
  ('Amoretto Sour',      'b2000000-0000-4000-8000-000000000016'::uuid, 15::numeric),
  ('Amoretto Sour',      'b2000000-0000-4000-8000-000000000017'::uuid, 150::numeric),
  ('Piña Colada',        'b2000000-0000-4000-8000-000000000020'::uuid, 60::numeric),
  ('Piña Colada',        'b2000000-0000-4000-8000-000000000021'::uuid, 120::numeric),
  ('Piña Colada',        'b2000000-0000-4000-8000-000000000022'::uuid, 45::numeric),
  ('Piña Colada',        'b2000000-0000-4000-8000-000000000017'::uuid, 200::numeric)
) AS recipe(item_name, ingredient_id, quantity_per_serving)
JOIN public.menu_items item
  ON normalize(lower(btrim(item.name)), NFC) = normalize(lower(recipe.item_name), NFC)
ON CONFLICT (menu_item_id, ingredient_id) DO UPDATE SET quantity_per_serving = EXCLUDED.quantity_per_serving;

-- Physical counts -----------------------------------------------------------
-- One count per active ingredient per Manila day. A zero delta confirms the
-- calculated stock, which clears Planning's "needs a physical count" warning.
INSERT INTO public.inventory_adjustments (id, ingredient_id, quantity_delta, reason, note, recorded_at)
SELECT
  md5('mesa-planning-setup-count-' || ingredient.id || '-' || (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date)::uuid,
  ingredient.id,
  0,
  'physical_count',
  'Dev setup count (seed 005)',
  CURRENT_TIMESTAMP
FROM public.ingredients ingredient
WHERE ingredient.is_active
ON CONFLICT (id) DO UPDATE SET recorded_at = EXCLUDED.recorded_at, note = EXCLUDED.note;

-- What Planning would still flag (all three result columns should be empty) --
SELECT
  (SELECT string_agg(item.name, ', ' ORDER BY item.name)
     FROM public.menu_items item
    WHERE item.is_active
      AND NOT EXISTS (SELECT 1 FROM public.menu_item_recipes recipe WHERE recipe.menu_item_id = item.id)) AS menu_items_without_recipe,
  (SELECT string_agg(ingredient.name, ', ' ORDER BY ingredient.name)
     FROM public.ingredients ingredient
    WHERE ingredient.is_active AND ingredient.supplier_id IS NULL) AS ingredients_without_supplier,
  (SELECT string_agg(ingredient.name, ', ' ORDER BY ingredient.name)
     FROM public.ingredients ingredient
    WHERE ingredient.is_active AND ingredient.par_level_quantity = 0) AS ingredients_without_par_level;

COMMIT;

/*
Manual rollback (DEV only). Counts and recipes first, because ingredients are
referenced with ON DELETE RESTRICT. If seed 004 or real orders have written
consumption rows for these ingredients, delete those rows first or deactivate
the ingredients instead (UPDATE ... SET is_active = false).

BEGIN;
DELETE FROM public.inventory_adjustments WHERE note = 'Dev setup count (seed 005)';
DELETE FROM public.menu_item_recipes WHERE ingredient_id::text LIKE 'b2000000-%';
DELETE FROM public.ingredients WHERE id::text LIKE 'b2000000-%';
UPDATE public.ingredients SET supplier_id = NULL, lead_time_days = 0 WHERE id = 'b1000000-0000-4000-8000-000000000004';
DELETE FROM public.suppliers WHERE id::text LIKE 'a2000000-%';
COMMIT;
*/
