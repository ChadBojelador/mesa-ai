/*
seed: 004_dev_order_history.sql
purpose: DEV ONLY. Sixteen weeks (112 days, ending yesterday in Asia/Manila) of
         realistic order history so owner analytics, AI insights and inventory
         planning have data to work with.
         - About 30-60 orders a day: busier Friday to Sunday, +20% on paydays
           (the 15th and the last day of the month), a slight upward trend, and
           day-to-day noise.
         - Lunch (11:00-13:00) and dinner (18:00-20:00) peaks, Manila time.
         - About 94% paid and completed, 4% expired unpaid, 2% cancelled by the
           customer.
         - Paid orders get a payment row (about 65% cash, 35% GCash) with cashier
           handling time, confirmed by the active cashier accounts (an admin if
           there is no cashier), and kitchen preparing/ready/completed times.
           Peak hours are slower at the counter and in the kitchen.
         - Weekends sell more Halo-halo, Mango Shake and Fried Chicken.
         - Recipe consumption rows for paid orders, and twice-weekly supplier
           deliveries for the seed 002 ingredients sized to the sales they
           cover, so the stock ledger stays positive.
         Order refs start with HIS-. Ids come from md5 of fixed keys, so the seed
         is safe to re-run: days already seeded are skipped, missing days (for
         example after running it again a week later) are added, and the
         delivery sizes are recalculated.
depends on: seed 001 (menu and tables), at least one active cashier or admin
            staff profile, migration 20261127120000_inventory_consumption_snapshots.sql.
            Seed 002 is optional; without it there are no recipes, so no
            consumption or deliveries are created. If you use seed 005, run it
            first: consumption is written only for recipes that exist when this
            seed runs, and days already seeded are never revisited.
notes:      Uses no temporary tables or functions, so it works in the Supabase
            SQL Editor, which may commit each statement on its own. Orders,
            lines, payments and consumption go in one statement, so they are
            all-or-nothing; the delivery statement after it can be re-run.
            Rows are inserted already paid, so the per-row payment triggers
            (consumption snapshot and customer tracking broadcast) do not fire;
            this seed writes the consumption rows itself. Inserting into orders
            still emits Realtime events, so close open cashier and kitchen
            screens before running it.
never run on production data.
*/

BEGIN;

-- Fail early with a clear message if the prerequisites are missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.dining_tables WHERE is_active) THEN
    RAISE EXCEPTION 'Seed 004 needs active dining tables. Run seed 001 first.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.menu_items WHERE name = 'Chicken Adobo Rice Meal') THEN
    RAISE EXCEPTION 'Seed 004 needs the seed 001 menu. Run seed 001 first.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff_profiles WHERE is_active AND role IN ('cashier', 'admin')) THEN
    RAISE EXCEPTION 'Seed 004 needs an active cashier or admin staff profile to confirm payments.';
  END IF;
END;
$$;

-- Orders, order lines, payments and recipe consumption in ONE statement, so it
-- needs no temporary tables and is all-or-nothing even if the SQL runner commits
-- each statement on its own.
-- Random-looking values are deterministic: ('x' || 8 hex chars of md5(key))
-- read as a 32-bit number and divided by 2^32 gives a value in [0, 1).
WITH bounds AS (
  SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date AS today
), refs AS (
  SELECT
    (SELECT array_agg(id ORDER BY table_code) FROM public.dining_tables WHERE is_active) AS tables,
    coalesce(
      (SELECT array_agg(id ORDER BY created_at) FROM public.staff_profiles WHERE is_active AND role = 'cashier'),
      (SELECT array_agg(id ORDER BY created_at) FROM public.staff_profiles WHERE is_active AND role = 'admin')
    ) AS cashiers,
    -- Weighted hour picker: lunch and dinner peaks.
    ARRAY[10, 11, 11, 11, 12, 12, 12, 12, 12, 13, 13, 13, 14, 14, 15, 16, 17, 17, 18, 18, 18, 18, 19, 19, 19, 19, 20, 20] AS hours
), days AS (
  SELECT day::date AS service_date, row_number() OVER (ORDER BY day) AS day_index
  FROM bounds, generate_series(bounds.today - 112, bounds.today - 1, interval '1 day') AS day
), volume AS (
  SELECT
    service_date,
    extract(isodow FROM service_date)::int >= 6 AS is_weekend,
    round(
      (ARRAY[32, 30, 34, 36, 48, 58, 52])[extract(isodow FROM service_date)::int]
      * (0.90 + 0.20 * day_index / 112.0)
      * CASE
          WHEN extract(day FROM service_date) = 15
            OR service_date = (date_trunc('month', service_date) + interval '1 month - 1 day')::date
          THEN 1.20 ELSE 1
        END
      * (0.85 + 0.30 * (('x' || substr(md5('volume-' || service_date), 1, 8))::bit(32)::bigint / 4294967296.0))
    )::int AS order_count
  FROM days
), drafts AS (
  SELECT
    ids.id,
    'HIS-' || to_char(v.service_date, 'YYYYMMDD') || '-' || lpad(n::text, 3, '0') AS order_ref,
    v.service_date,
    v.is_weekend,
    r.tables[1 + floor(rnd.u[1] * array_length(r.tables, 1))::int] AS table_id,
    r.cashiers[1 + floor(rnd.u[2] * array_length(r.cashiers, 1))::int] AS cashier_id,
    r.hours[1 + floor(rnd.u[3] * array_length(r.hours, 1))::int] AS hour_of_day,
    rnd.u[4] AS u_minute,
    rnd.u[5] AS u_outcome,
    rnd.u[6] AS u_method,
    rnd.u[7] AS u_walk,
    rnd.u[8] AS u_handling,
    rnd.u[9] AS u_queue,
    rnd.u[10] AS u_prep,
    rnd.u[11] AS u_handoff,
    rnd.u[12] AS u_lines,
    rnd.u[13] AS u_tender,
    rnd.u[14] AS u_gcash_ref
  FROM volume v
  CROSS JOIN refs r
  CROSS JOIN LATERAL generate_series(1, v.order_count) AS n
  CROSS JOIN LATERAL (SELECT md5('mesa-history-order-' || v.service_date || '-' || n)::uuid AS id) ids
  CROSS JOIN LATERAL (
    SELECT array_agg(('x' || substr(md5('mesa-history-' || ids.id || '-' || k), 1, 8))::bit(32)::bigint / 4294967296.0 ORDER BY k) AS u
    FROM generate_series(1, 14) AS k
  ) rnd
  -- Re-runs: days already seeded are left exactly as they are.
  WHERE NOT EXISTS (SELECT 1 FROM public.orders existing WHERE existing.id = ids.id)
), timed AS (
  SELECT
    d.*,
    d.hour_of_day IN (11, 12, 13, 18, 19) AS is_peak,
    (d.service_date + make_interval(hours => d.hour_of_day, secs => floor(d.u_minute * 3600)::int)) AT TIME ZONE 'Asia/Manila' AS created_at,
    CASE WHEN d.u_outcome < 0.04 THEN 'expired' WHEN d.u_outcome < 0.06 THEN 'cancelled' ELSE 'completed' END AS order_status,
    CASE WHEN d.u_method < 0.35 THEN 'gcash' ELSE 'cash' END AS payment_method
  FROM drafts d
), handled AS (
  SELECT
    t.*,
    (CASE WHEN t.payment_method = 'cash' THEN 35 + t.u_handling * 75 ELSE 25 + t.u_handling * 45 END
      + CASE WHEN t.is_peak THEN 20 ELSE 0 END)::int AS handling_seconds,
    t.created_at + make_interval(secs => (60 + t.u_walk * 420)::int) AS scanned_at
  FROM timed t
), history_orders AS (
  SELECT
    h.id, h.order_ref, h.service_date, h.is_weekend, h.table_id, h.cashier_id,
    h.u_lines, h.u_tender, h.u_gcash_ref,
    h.order_status,
    CASE WHEN h.order_status = 'completed' THEN 'paid' ELSE 'unpaid' END AS payment_status,
    h.payment_method,
    h.handling_seconds,
    h.created_at,
    h.created_at + interval '20 minutes' AS expires_at,
    CASE WHEN h.order_status = 'completed' THEN h.scanned_at END AS scanned_at,
    CASE WHEN h.order_status = 'completed' THEN h.scanned_at + make_interval(secs => h.handling_seconds) END AS confirmed_at,
    CASE WHEN h.order_status = 'cancelled' THEN h.created_at + make_interval(secs => (120 + h.u_walk * 480)::int) END AS cancelled_at,
    -- Kitchen gaps in seconds: queue before cooking, cooking, hand-off.
    (60 + h.u_queue * CASE WHEN h.is_peak THEN 600 ELSE 240 END)::int AS queue_seconds,
    (360 + h.u_prep * 660)::int AS prep_seconds,
    (60 + h.u_handoff * 240)::int AS handoff_seconds
  FROM handled h
), popularity(item_name, weekday_weight, weekend_weight) AS (
  VALUES
    ('Chicken Adobo Rice Meal', 10, 9),
    ('Pork Sisig', 9, 10),
    ('Fried Chicken (2 pcs)', 8, 10),
    ('Beef Tapa', 6, 5),
    ('Burger Steak Meal', 5, 5),
    ('Pancit Canton', 4, 5),
    ('French Fries', 6, 7),
    ('Iced Tea', 9, 8),
    ('Iced Latte', 6, 3),
    ('Mango Shake', 4, 7),
    ('Bottled Water', 4, 3),
    ('Halo-halo', 3, 7),
    ('Leche Flan', 3, 4)
), menu AS (
  SELECT item.id AS menu_item_id, item.name, item.price, item.cost_price, p.weekday_weight, p.weekend_weight
  FROM popularity p
  JOIN public.menu_items item ON item.name = p.item_name
), ranges AS (
  SELECT
    menu.*,
    (sum(weekday_weight) OVER (ORDER BY name) - weekday_weight)::numeric / sum(weekday_weight) OVER () AS weekday_lo,
    sum(weekday_weight) OVER (ORDER BY name)::numeric / sum(weekday_weight) OVER () AS weekday_hi,
    (sum(weekend_weight) OVER (ORDER BY name) - weekend_weight)::numeric / sum(weekend_weight) OVER () AS weekend_lo,
    sum(weekend_weight) OVER (ORDER BY name)::numeric / sum(weekend_weight) OVER () AS weekend_hi
  FROM menu
), lines AS (
  SELECT
    o.id AS order_id,
    o.is_weekend,
    ('x' || substr(md5('mesa-history-item-' || o.id || '-' || line_no), 1, 8))::bit(32)::bigint / 4294967296.0 AS u_item
  FROM history_orders o
  CROSS JOIN LATERAL generate_series(
    1,
    CASE WHEN o.u_lines < 0.25 THEN 1 WHEN o.u_lines < 0.65 THEN 2 WHEN o.u_lines < 0.90 THEN 3 ELSE 4 END
  ) AS line_no
), history_items AS (
  -- A menu item picked twice in one order becomes quantity 2.
  SELECT
    md5('mesa-history-item-' || l.order_id || '-' || r.menu_item_id)::uuid AS id,
    l.order_id,
    r.menu_item_id,
    r.name AS item_name,
    count(*)::int
      + CASE WHEN ('x' || substr(md5('mesa-history-qty-' || l.order_id || '-' || r.menu_item_id), 1, 8))::bit(32)::bigint / 4294967296.0 < 0.12 THEN 1 ELSE 0 END
      AS quantity,
    r.price AS unit_price,
    r.cost_price AS unit_cost
  FROM lines l
  JOIN ranges r
    ON l.u_item >= CASE WHEN l.is_weekend THEN r.weekend_lo ELSE r.weekday_lo END
   AND l.u_item < CASE WHEN l.is_weekend THEN r.weekend_hi ELSE r.weekday_hi END
  GROUP BY l.order_id, r.menu_item_id, r.name, r.price, r.cost_price
), totals AS (
  SELECT order_id, sum(unit_price * quantity) AS subtotal
  FROM history_items
  GROUP BY order_id
), new_orders AS (
  -- Totals come from the lines; prices and costs are copied at order time.
  INSERT INTO public.orders (
    id, order_ref, table_id, idempotency_key, order_status, payment_status, subtotal, total,
    expires_at, created_at, confirmed_at, preparing_at, ready_at, completed_at,
    cancelled_at, cancel_reason, updated_at
  )
  SELECT
    o.id,
    o.order_ref,
    o.table_id,
    'mesa-history-' || o.id,
    o.order_status::public.order_status,
    o.payment_status::public.payment_status,
    totals.subtotal,
    totals.subtotal,
    o.expires_at,
    o.created_at,
    o.confirmed_at,
    o.confirmed_at + make_interval(secs => o.queue_seconds),
    o.confirmed_at + make_interval(secs => o.queue_seconds + o.prep_seconds),
    o.confirmed_at + make_interval(secs => o.queue_seconds + o.prep_seconds + o.handoff_seconds),
    o.cancelled_at,
    CASE WHEN o.order_status = 'cancelled' THEN 'Cancelled by customer' END,
    coalesce(
      o.confirmed_at + make_interval(secs => o.queue_seconds + o.prep_seconds + o.handoff_seconds),
      o.cancelled_at,
      o.expires_at
    )
  FROM history_orders o
  JOIN totals ON totals.order_id = o.id
  ON CONFLICT (id) DO NOTHING
  RETURNING id, total
), new_items AS (
  INSERT INTO public.order_items (id, order_id, menu_item_id, item_name, quantity, unit_price, unit_cost, line_total)
  SELECT item.id, item.order_id, item.menu_item_id, item.item_name, item.quantity, item.unit_price, item.unit_cost, item.unit_price * item.quantity
  FROM history_items item
  JOIN new_orders ON new_orders.id = item.order_id
  ON CONFLICT (id) DO NOTHING
  RETURNING id
), new_payments AS (
  INSERT INTO public.payments (
    id, order_id, method, amount, amount_tendered, change_given, reference_number,
    confirmed_by, scanned_at, confirmed_at, handling_seconds, created_at
  )
  SELECT
    md5('mesa-history-payment-' || o.id)::uuid,
    o.id,
    o.payment_method::public.payment_method,
    paid.total,
    tender.amount_tendered,
    tender.amount_tendered - paid.total,
    CASE WHEN o.payment_method = 'gcash'
      THEN '10' || lpad(floor(o.u_gcash_ref * 100000000000)::bigint::text, 11, '0')
    END,
    o.cashier_id,
    o.scanned_at,
    o.confirmed_at,
    o.handling_seconds,
    o.confirmed_at
  FROM history_orders o
  JOIN new_orders paid ON paid.id = o.id
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN o.payment_method <> 'cash' THEN NULL
      WHEN o.u_tender < 0.30 THEN paid.total
      WHEN o.u_tender < 0.80 THEN ceil(paid.total / 100) * 100
      ELSE ceil(paid.total / 500) * 500
    END AS amount_tendered
  ) tender
  WHERE o.payment_status = 'paid'
  ON CONFLICT DO NOTHING
  RETURNING id
), new_consumption AS (
  -- What the payment trigger would have recorded (it does not fire on INSERT).
  INSERT INTO public.order_item_ingredient_consumptions (order_item_id, ingredient_id, quantity, confirmed_at)
  SELECT item.id, recipe.ingredient_id, item.quantity * recipe.quantity_per_serving, o.confirmed_at
  FROM history_items item
  JOIN history_orders o ON o.id = item.order_id AND o.payment_status = 'paid'
  JOIN new_orders ON new_orders.id = o.id
  JOIN public.menu_item_recipes recipe ON recipe.menu_item_id = item.menu_item_id
  ON CONFLICT (order_item_id, ingredient_id) DO NOTHING
  RETURNING order_item_id
)
SELECT
  (SELECT count(*) FROM new_orders) AS orders_added,
  (SELECT count(*) FROM new_items) AS order_items_added,
  (SELECT count(*) FROM new_payments) AS payments_added,
  (SELECT count(*) FROM new_consumption) AS consumption_rows_added;

-- 6. Supplier deliveries for the seed 002 ingredients: one when the ingredient was
-- created, then every Monday and Thursday at 07:00 Manila. Each covers the sales
-- until the next delivery, rounded up to 100 base units.
WITH bounds AS (
  SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Manila')::date AS today
), fixture AS (
  SELECT id, created_at, (created_at AT TIME ZONE 'Asia/Manila')::date AS start_date
  FROM public.ingredients
  WHERE id::text LIKE 'b1000000-%'
), deliveries AS (
  SELECT
    f.id AS ingredient_id,
    day::date AS delivery_date,
    greatest((day::date + time '07:00') AT TIME ZONE 'Asia/Manila', f.created_at + interval '1 minute') AS delivered_at
  FROM fixture f
  CROSS JOIN bounds b
  CROSS JOIN LATERAL generate_series(f.start_date, b.today - 1, interval '1 day') AS day
  WHERE day::date = f.start_date OR extract(isodow FROM day) IN (1, 4)
), windows AS (
  SELECT d.*, lead(d.delivered_at) OVER (PARTITION BY d.ingredient_id ORDER BY d.delivered_at) AS next_at
  FROM deliveries d
), sized AS (
  SELECT
    w.ingredient_id,
    w.delivery_date,
    w.delivered_at,
    (
      SELECT coalesce(sum(c.quantity), 0)
      FROM public.order_item_ingredient_consumptions c
      WHERE c.ingredient_id = w.ingredient_id
        AND c.confirmed_at >= w.delivered_at
        AND (w.next_at IS NULL OR c.confirmed_at < w.next_at)
    ) AS used
  FROM windows w
)
INSERT INTO public.inventory_adjustments (id, ingredient_id, quantity_delta, reason, note, recorded_at)
SELECT
  md5('mesa-history-delivery-' || s.ingredient_id || '-' || s.delivery_date)::uuid,
  s.ingredient_id,
  ceil(s.used / 100.0) * 100,
  'delivery_correction',
  'Seed 004: supplier delivery',
  s.delivered_at
FROM sized s
WHERE s.used > 0
ON CONFLICT (id) DO UPDATE SET quantity_delta = EXCLUDED.quantity_delta, recorded_at = EXCLUDED.recorded_at;

SELECT
  (SELECT count(*) FROM public.orders WHERE order_ref LIKE 'HIS-%') AS history_orders,
  (SELECT count(*) FROM public.orders WHERE order_ref LIKE 'HIS-%' AND payment_status = 'paid') AS history_paid_orders,
  (SELECT count(*) FROM public.order_items item JOIN public.orders o ON o.id = item.order_id WHERE o.order_ref LIKE 'HIS-%') AS history_order_items,
  (SELECT min(created_at AT TIME ZONE 'Asia/Manila')::date FROM public.orders WHERE order_ref LIKE 'HIS-%') AS first_day,
  (SELECT max(created_at AT TIME ZONE 'Asia/Manila')::date FROM public.orders WHERE order_ref LIKE 'HIS-%') AS last_day,
  (SELECT count(*) FROM public.inventory_adjustments WHERE note = 'Seed 004: supplier delivery') AS deliveries;

COMMIT;

-- Rollback (manual, DEV only). Removes everything this seed created.
-- BEGIN;
-- DELETE FROM public.inventory_adjustments WHERE note = 'Seed 004: supplier delivery';
-- DELETE FROM public.payments WHERE order_id IN (SELECT id FROM public.orders WHERE order_ref LIKE 'HIS-%');
-- DELETE FROM public.orders WHERE order_ref LIKE 'HIS-%';  -- cascades to order_items and their consumption rows
-- COMMIT;
