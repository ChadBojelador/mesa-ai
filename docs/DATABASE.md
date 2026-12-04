# MESA-AI Database

## Migration Changelog

| # | File name | Description | Author | Created | Status | Applied date |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `20261122100000_extensions_enums_and_helpers.sql` | Enable pgcrypto, create shared enums, and add the updated-at trigger function. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 2 | `20261122100100_staff_and_tables.sql` | Create staff profiles and dining tables. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 3 | `20261122100200_menu.sql` | Create menu categories and menu items. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 4 | `20261122100300_orders.sql` | Create order counters, orders, order items, and order status history. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 5 | `20261122100400_payments.sql` | Create payment records for counter and future online payments. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 6 | `20261122100500_indexes_triggers_and_rls.sql` | Add operational and analytics indexes, updated-at triggers, and RLS. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 7 | `20261122100600_create_order_function.sql` | Add the atomic customer order creation RPC function. | TBD | 2026-11-22 | Applied | 2026-11-22 |
| 8 | `20261124100000_staff_pin.sql` | Add `pin_code` column to `staff_profiles` for quick POS shift switching. | Dev 2 | 2026-11-24 | Applied | Verified 2026-11-29 |
| 9 | `20261125100000_fix_drinks_category_and_order_check.sql` | Reactivate Drinks category, backfill/scrub PIN metadata, and check parent category `is_active` in `create_order`. | Dev 2 | 2026-11-25 | Applied | Verified 2026-11-29 |
| 10 | `20261126120000_security_and_order_workflow.sql` | Hash staff PINs, add PIN audit/lockout, and enforce expiry, payment, and kitchen lifecycle RPCs. | Codex | 2026-11-26 | Applied | Verified 2026-11-29 |
| 11 | `20261127100000_inventory_advisor_foundation.sql` | Create suppliers, ingredients, recipes, inventory adjustments, planning events, Advisor acknowledgements, indexes, triggers, and admin RLS. | Codex | 2026-11-27 | Applied | Verified 2026-11-29 |
| 12 | `20261127110000_inventory_recipe_replacement.sql` | Add atomic recipe replacement RPC with active-ingredient validation. | Codex | 2026-11-27 | Applied | Verified 2026-11-29 |
| 13 | `20261127120000_inventory_consumption_snapshots.sql` | Create `order_item_ingredient_consumptions` for per-order ingredient consumption snapshots. | Codex | 2026-11-27 | Applied | Verified 2026-11-29 |
| 14 | `20261128100000_fix_staff_pin_regex.sql` | Fix double-escaped regex and include `extensions` in `search_path` for `verify_staff_pin` and `set_staff_pin`. | Antigravity | 2026-11-28 | Applied | Verified 2026-11-29 |
| 15 | `20261129100000_cashier_kitchen_realtime.sql` | Record cashier scan time in `confirm_order_payment` (new `p_scanned_at` signature), lock the payment and lifecycle RPCs to the service role, and publish `orders` to Supabase Realtime for active staff. | Claude | 2026-11-29 | Applied | Verified 2026-11-30 |
| 16 | `20261129120000_customer_order_tracking_broadcast.sql` | Broadcast order status changes on a per-order Realtime topic (`order-tracking:<sha256 of tracking token>`) so the customer tracking page updates live. | Claude | 2026-11-29 | Applied | Verified 2026-11-30 |
| 17 | `20261130100000_menu_images_bucket.sql` | Create the public `menu-images` Storage bucket (3 MB, JPEG/PNG/WebP) for menu item photos. | Claude | 2026-11-30 | Applied | 2026-11-30 |
| 18 | `20261130110000_staff_photos.sql` | Add `staff_profiles.photo_url` and the public `staff-photos` Storage bucket (3 MB, JPEG/PNG/WebP). | Claude | 2026-11-30 | Applied | Verified 2026-11-30 |
| 19 | `20261201100000_revoke_public_execute_on_definer_functions.sql` | Revoke `anon` and `authenticated` execute on `set_staff_pin`, `verify_staff_pin`, `replace_menu_item_recipe` and the consumption snapshot trigger function, so only the Express API can call them. | Claude | 2026-12-01 | Applied | Verified 2026-11-30 |
| 20 | `20261201110000_cancel_unpaid_orders.sql` | Add `cancel_unpaid_order()` (cashier or customer cancels a pending, unpaid order with a reason; service role only) and `orders.cancelled_by`. | Claude | 2026-12-01 | Applied | Verified 2026-11-30 |
| 21 | `20261202100000_schedule_expire_unpaid_orders.sql` | Enable `pg_cron` and run `expire_unpaid_orders()` every minute (job `expire-unpaid-orders`), so unpaid orders still expire while the free-tier API is asleep. Check with the queries in the file header. | Claude | 2026-12-02 | Applied | Verified 2026-11-30 |

Migrations 8–14 were confirmed applied on 2026-11-29 and migrations 15–20 on 2026-11-30 with `supabase/checks/migration_status.sql` (every row `true`); their exact application dates were not recorded. That check covers migrations 8–20: run it after applying anything and update the Status column from its output. Migration 21 is not in the check; it was confirmed on 2026-11-30 with the queries in its file header. "Unconfirmed" means nobody has run the check since the migration was written.

## Seed Data

| File name | Purpose | Date applied | Environment | Safe to re-run |
| --- | --- | --- | --- | --- |
| `001_dev_menu_and_tables.sql` | Seed 4 menu categories, 13 menu items, and 10 dining tables. | 2026-11-22 | DEV ONLY | Yes |
| `002_dev_inventory_advisor_fixture.sql` | Seed realistic Inventory Advisor data after seed 001 and migrations 11–12. | Not applied | DEV ONLY | Yes |
| `003_dev_staff_photos.sql` | Set demo staff photos (admin Bojelador, cashier, kitchen) to the images in `client/public/staff-photos/`. Run after migration 18 (`20261130110000_staff_photos.sql`). | Not applied | DEV ONLY | Yes |
| `004_dev_order_history.sql` | Seed 16 weeks of order history (about 4,700 orders with payments, kitchen times and recipe consumption) plus supplier deliveries for the seed 002 ingredients. Run after seeds 001 and 002. | Not applied | DEV ONLY | Yes |
| `005_dev_planning_setup.sql` | Complete the Inventory Advisor setup: 3 more suppliers (and one for Cooking oil), 22 ingredients with par levels, placeholder recipes for every active menu item seed 002 does not cover, and a physical count today for every active ingredient. Run after seed 002 and before seed 004. Rerun weekly to refresh counts. | Not applied | DEV ONLY | Yes |

Seed data must never be run against production data.

## ERD

```mermaid
erDiagram
  auth_users ||--o| staff_profiles : "linked to"
  staff_profiles ||--o{ orders : "changes"
  staff_profiles ||--o{ payments : "confirms"
  dining_tables ||--o{ orders : "contains"
  menu_categories ||--o{ menu_items : "categorizes"
  menu_items ||--o{ order_items : "referenced by"
  menu_items ||--o{ menu_item_recipes : "uses"
  suppliers ||--o{ ingredients : "provides"
  ingredients ||--o{ menu_item_recipes : "used by"
  ingredients ||--o{ inventory_adjustments : "adjusted by"
  orders ||--o{ order_items : "has"
  orders ||--o{ order_status_history : "tracks"
  orders ||--o| payments : "paid by"
  staff_profiles ||--o{ inventory_adjustments : "records"
  staff_profiles ||--o{ planning_events : "creates"
  staff_profiles ||--o{ advisor_recommendation_acknowledgements : "acknowledges"

  auth_users {
    uuid id PK
  }
  staff_profiles {
    uuid id PK
    text full_name
    user_role role
    boolean is_active
    text pin_code
    timestamptz created_at
    timestamptz updated_at
  }
  dining_tables {
    uuid id PK
    text table_code UK
    text label
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  menu_categories {
    uuid id PK
    text name UK
    integer sort_order
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  menu_items {
    uuid id PK
    uuid category_id FK
    text name
    text description
    text image_url
    numeric price
    numeric cost_price
    boolean is_available
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  suppliers {
    uuid id PK
    text name UK
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  ingredients {
    uuid id PK
    text name UK
    text base_unit
    numeric on_hand_quantity
    numeric par_level_quantity
    numeric unit_cost
    uuid supplier_id FK
    integer lead_time_days
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  menu_item_recipes {
    uuid id PK
    uuid menu_item_id FK
    uuid ingredient_id FK
    numeric quantity_per_serving
    timestamptz created_at
    timestamptz updated_at
  }
  inventory_adjustments {
    uuid id PK
    uuid ingredient_id FK
    numeric quantity_delta
    inventory_adjustment_reason reason
    uuid recorded_by FK
    timestamptz recorded_at
    timestamptz created_at
  }
  planning_events {
    uuid id PK
    text title
    planning_event_type event_type
    date starts_on
    date ends_on
    numeric demand_adjustment_pct
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }
  advisor_recommendation_acknowledgements {
    uuid id PK
    text recommendation_key
    uuid acknowledged_by FK
    timestamptz acknowledged_at
    timestamptz created_at
  }
  order_counters {
    date counter_date PK
    integer last_number
  }
  orders {
    uuid id PK
    text order_ref UK
    uuid table_id FK
    text idempotency_key UK
    order_status order_status
    payment_status payment_status
    numeric subtotal
    numeric total
    text customer_notes
    timestamptz expires_at
    timestamptz created_at
    timestamptz confirmed_at
    timestamptz preparing_at
    timestamptz ready_at
    timestamptz completed_at
    timestamptz cancelled_at
    text cancel_reason
    timestamptz updated_at
  }
  order_items {
    uuid id PK
    uuid order_id FK
    uuid menu_item_id FK
    text item_name
    integer quantity
    numeric unit_price
    numeric unit_cost
    numeric line_total
    text notes
  }
  order_status_history {
    uuid id PK
    uuid order_id FK
    order_status from_status
    order_status to_status
    uuid changed_by FK
    text note
    timestamptz created_at
  }
  payments {
    uuid id PK
    uuid order_id FK
    payment_method method
    numeric amount
    numeric amount_tendered
    numeric change_given
    text reference_number
    uuid confirmed_by FK
    timestamptz scanned_at
    timestamptz confirmed_at
    integer handling_seconds
    text provider
    text provider_reference
    timestamptz created_at
  }
```

## Data Dictionary

### `staff_profiles`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key and matching Supabase Auth user identifier. |
| `full_name` | `text` | Staff member display name. |
| `role` | `user_role` | Application role: admin, cashier, or kitchen. |
| `is_active` | `boolean` | Whether the account is active. |
| `pin_code` | `text` | Optional 4-to-6 digit numeric PIN for quick POS shift switching (added in `20261124100000_staff_pin.sql`). |
| `pin_hash` | `text` | Bcrypt hash of the optional 4-digit quick-switch PIN; plaintext values are removed by migration 10. |
| `created_at` | `timestamptz` | Profile creation time. |
| `updated_at` | `timestamptz` | Last profile update time. |

### `dining_tables`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `table_code` | `text` | Unique code embedded in a table QR URL. |
| `label` | `text` | Human-readable table name or number. |
| `is_active` | `boolean` | Whether the table accepts new orders. |
| `created_at` | `timestamptz` | Table creation time. |
| `updated_at` | `timestamptz` | Last table update time. |

### `menu_categories`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `name` | `text` | Unique category name. |
| `sort_order` | `integer` | Customer-facing display order. |
| `is_active` | `boolean` | Whether the category is active. |
| `created_at` | `timestamptz` | Category creation time. |
| `updated_at` | `timestamptz` | Last category update time. |

### `menu_items`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `category_id` | `uuid` | Parent menu category. |
| `name` | `text` | Menu item name. |
| `description` | `text` | Optional item description. |
| `image_url` | `text` | Optional item image URL. |
| `price` | `numeric(10,2)` | Current selling price in PHP. |
| `cost_price` | `numeric(10,2)` | Estimated cost per serving in PHP. |
| `is_available` | `boolean` | Manual sold-out availability flag. |
| `is_active` | `boolean` | Soft-delete flag. |
| `created_at` | `timestamptz` | Item creation time. |
| `updated_at` | `timestamptz` | Last item update time. |

### `suppliers`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `name` | `text` | Unique supplier name used to group purchase recommendations. |
| `contact_name`, `phone`, `email` | `text` | Optional purchasing contact information. |
| `is_active` | `boolean` | Whether this supplier can be selected for active ingredients. |
| `created_at`, `updated_at` | `timestamptz` | Audit timestamps. |

### `ingredients`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `name` | `text` | Unique ingredient name. |
| `base_unit` | `text` | Normalized unit: `g`, `ml`, `piece`, `pack`, or `portion`. |
| `on_hand_quantity` | `numeric(12,3)` | Initial/current counted stock in the base unit. |
| `par_level_quantity` | `numeric(12,3)` | Buffer to retain after projected lead-time consumption. |
| `unit_cost` | `numeric(12,2)` | Estimated PHP cost of one base unit. |
| `supplier_id` | `uuid` | Optional supplying vendor. |
| `lead_time_days` | `integer` | Supplier lead time used by restock calculations. |
| `is_active` | `boolean` | Soft-delete/availability flag for planning. |
| `created_at`, `updated_at` | `timestamptz` | Audit timestamps. |

### `menu_item_recipes`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `menu_item_id` | `uuid` | Menu item prepared with this ingredient. |
| `ingredient_id` | `uuid` | Ingredient consumed per serving. |
| `quantity_per_serving` | `numeric(12,3)` | Positive quantity in the ingredient's base unit. |
| `created_at`, `updated_at` | `timestamptz` | Audit timestamps. |

Each menu-item/ingredient pair is unique.

### `inventory_adjustments`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `ingredient_id` | `uuid` | Ingredient affected by the immutable ledger entry. |
| `quantity_delta` | `numeric(12,3)` | Signed base-unit adjustment; zero is allowed for a confirmed physical count. |
| `reason` | `inventory_adjustment_reason` | `physical_count`, `wastage`, `delivery_correction`, or `manual_correction`. |
| `note` | `text` | Optional explanation or reference. |
| `recorded_by` | `uuid` | Staff member who recorded the adjustment, if retained. |
| `recorded_at`, `created_at` | `timestamptz` | Operational and audit timestamps. |

### `planning_events`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `title` | `text` | Owner-facing description of the event. |
| `event_type` | `planning_event_type` | `promotion`, `holiday`, `closure`, or `large_order`. |
| `starts_on`, `ends_on` | `date` | Inclusive event date range. |
| `demand_adjustment_pct` | `numeric(7,2)` | Demand change from -100% through +500%; closures must be -100%. |
| `note` | `text` | Optional planning context. |
| `created_by` | `uuid` | Admin who entered the event, if retained. |
| `created_at`, `updated_at` | `timestamptz` | Audit timestamps. |

### `advisor_recommendation_acknowledgements`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `recommendation_key` | `text` | Stable key for a calculated, read-only Advisor recommendation. |
| `acknowledged_by` | `uuid` | Admin who reviewed the recommendation. |
| `acknowledged_at` | `timestamptz` | Review timestamp. |
| `note` | `text` | Optional review note. |
| `created_at` | `timestamptz` | Audit timestamp. |

Each admin can acknowledge a recommendation key once.

### `order_counters`

| Column | Type | Purpose |
| --- | --- | --- |
| `counter_date` | `date` | Date for the daily order sequence. |
| `last_number` | `integer` | Last generated sequence number for the date. |

### `orders`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `order_ref` | `text` | Human-readable `ORD-YYYYMMDD-0001` reference. |
| `table_id` | `uuid` | Dining table associated with the order. |
| `idempotency_key` | `text` | Unique key preventing duplicate order submissions. |
| `order_status` | `order_status` | Fulfillment lifecycle status. |
| `payment_status` | `payment_status` | Separate payment lifecycle status. |
| `subtotal` | `numeric(10,2)` | Sum of order item line totals. |
| `total` | `numeric(10,2)` | Final amount due in PHP. |
| `customer_notes` | `text` | Optional customer instructions. |
| `expires_at` | `timestamptz` | Automatic expiration time for unpaid orders. |
| `created_at` | `timestamptz` | Order creation time. |
| `confirmed_at` | `timestamptz` | Time the paid order was confirmed. |
| `preparing_at` | `timestamptz` | Time preparation began. |
| `ready_at` | `timestamptz` | Time the order became ready. |
| `completed_at` | `timestamptz` | Time the order was completed. |
| `cancelled_at` | `timestamptz` | Time the order was cancelled. |
| `cancel_reason` | `text` | Optional cancellation reason. |
| `updated_at` | `timestamptz` | Last order update time. |

### `order_items`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `order_id` | `uuid` | Parent order. |
| `menu_item_id` | `uuid` | Reference to the source menu item. |
| `item_name` | `text` | Item name snapshot. |
| `quantity` | `integer` | Ordered quantity. |
| `unit_price` | `numeric(10,2)` | Selling price snapshot in PHP. |
| `unit_cost` | `numeric(10,2)` | Item cost snapshot in PHP. |
| `line_total` | `numeric(10,2)` | Quantity multiplied by unit price. |
| `notes` | `text` | Optional item instructions. |

### `order_status_history`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `order_id` | `uuid` | Parent order. |
| `from_status` | `order_status` | Previous status; may be null. |
| `to_status` | `order_status` | New status. |
| `changed_by` | `uuid` | Optional staff profile responsible. |
| `note` | `text` | Optional transition note. |
| `created_at` | `timestamptz` | Status transition time. |

### `payments`

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid` | Primary key. |
| `order_id` | `uuid` | Unique paid order reference. |
| `method` | `payment_method` | Cash, GCash, or future online method. |
| `amount` | `numeric(10,2)` | Payment amount in PHP. |
| `amount_tendered` | `numeric(10,2)` | Cash received; nullable for other methods. |
| `change_given` | `numeric(10,2)` | Cash change returned. |
| `reference_number` | `text` | GCash or external payment reference. |
| `confirmed_by` | `uuid` | Confirming staff profile. |
| `scanned_at` | `timestamptz` | Time the cashier loaded or scanned the order. |
| `confirmed_at` | `timestamptz` | Time payment was confirmed. |
| `handling_seconds` | `integer` | Scan-to-confirmation queue metric. |
| `provider` | `text` | Future online provider name. |
| `provider_reference` | `text` | Future provider transaction identifier. |
| `created_at` | `timestamptz` | Payment record creation time. |

## RPC Functions

### `public.create_order`

The `create_order(p_table_code, p_idempotency_key, p_customer_notes, p_items, p_expiry_minutes)` RPC atomically creates or repeats a customer order.

| Parameter | Type | Purpose |
| --- | --- | --- |
| `p_table_code` | `text` | QR code of the active dining table. |
| `p_idempotency_key` | `text` | Unique submission key preventing duplicate orders. |
| `p_customer_notes` | `text` | Optional notes for the whole order. |
| `p_items` | `jsonb` | Menu item IDs, quantities, and item notes. |
| `p_expiry_minutes` | `integer` | Minutes before an unpaid order expires. |

The function validates the table and every menu item, merges repeated items, snapshots prices and costs, creates the order and status history, and returns a JSON order object.

Its return object can be:

- A new order: `isNew = true`, the order reference and statuses, subtotal and total, expiration, table, items, and status timestamps.
- An existing idempotent order: `isNew = false`, with the same stored order details.
- An error object: `errorCode` and `message`, plus `itemName` or `menuItemId` when applicable.

Error codes:

- `INVALID_REQUEST`: Missing idempotency key or invalid item structure or quantity.
- `TABLE_INVALID`: The table code is unknown or inactive.
- `ITEM_MISSING`: The requested menu item does not exist.
- `ITEM_INACTIVE`: The menu item is inactive.
- `ITEM_SOLD_OUT`: The menu item is sold out.

## Enums

### `user_role`

- `admin`
- `cashier`
- `kitchen`

### `order_status`

- `pending`
- `confirmed`
- `preparing`
- `ready`
- `completed`
- `cancelled`
- `expired`

### `payment_status`

- `unpaid`
- `paid`
- `cancelled`

### `payment_method`

- `cash`
- `gcash`
- `online`

### `inventory_adjustment_reason`

- `physical_count`
- `wastage`
- `delivery_correction`
- `manual_correction`

### `planning_event_type`

- `promotion`
- `holiday`
- `closure`
- `large_order`

## Design Decisions

- Order item records store `item_name`, `unit_price`, and `unit_cost` snapshots so menu changes do not alter historical order or profit calculations.
- Menu items use `is_active` as a soft-delete flag; they are never hard-deleted because orders continue to reference them.
- `order_status` and `payment_status` are separate columns so fulfillment and payment lifecycles can evolve independently.
- `idempotency_key` is unique and prevents duplicate customer order submissions.
- Row Level Security is enabled on every table. The Express backend uses the Supabase service role and enforces application roles itself, while no anon policies are created. Never expose or use the service role key in client code.
- `SECURITY DEFINER` functions must revoke execute from `PUBLIC, anon, authenticated` by name and grant it to `service_role`. Supabase grants new public-schema functions to `anon` and `authenticated` directly, so revoking from `PUBLIC` alone is not enough.
- Unpaid orders are expired by `expire_unpaid_orders()`, which the Express server runs every minute (`server/src/jobs/expire-unpaid-orders.job.js`) and before cashier and customer order reads.
- Gross profit is sales revenue minus the cost snapshots on sold order items. It does not represent net profit.
- Online payments are represented by `payment_method.online` plus nullable provider fields, allowing future providers without redesigning the core payment schema.
- Inventory stock is normalized to one base unit per ingredient. Recipes consume that same unit; cross-unit conversion and inventory lots are deliberately deferred.
- Inventory adjustments are immutable audit records. The Owner Advisor will calculate stock from a count baseline, later adjustments, and paid-order recipe consumption rather than silently overwriting adjustment history.
- Supplier lead time plus ingredient par level defines the restock safety buffer. Missing recipes, supplier details, or recent counts must result in Advisor setup warnings rather than invented purchase quantities.
- The new inventory and Advisor tables use active-admin RLS policies for direct Supabase access. The Express backend remains the primary service-role access boundary and must enforce admin authorization on every corresponding route.

## How to Add a Migration

1. Name the file using `YYYYMMDDHHMMSS_short_snake_case_description.sql`.
2. Create a later timestamp than every existing migration.
3. Add the standard header comment with purpose, author, date, dependency, and affected tables.
4. Keep the migration limited to one logical database change.
5. Use IF NOT EXISTS where safe and never modify an applied migration.
6. Add important table and column comments.
7. End the file with a manual rollback SQL block under `-- DOWN (manual rollback)`.
8. Add the migration to this changelog with status `Pending`.
9. Paste and execute the migration in the Supabase SQL Editor after review.
10. Update the status to `Applied` and record the application date.
