# MESA-AI API

All endpoints are under `/api`. Responses and errors use JSON. Staff endpoints need `Authorization: Bearer <accessToken>` from `POST /api/auth/login`; a missing or expired token returns `401`, a role without access returns `403 ROLE_FORBIDDEN`.

Sections: customer and order endpoints (below), [Staff authentication](#staff-authentication), [Owner management](#owner-management-admin), [Cashier and kitchen](#cashier-and-kitchen-endpoints), [Analytics](#analytics-endpoints), [AI Advisor and planning](#owner-ai-advisor-endpoints-dev-2).

**Test status:** The customer and order endpoints below are tested and passing.

Responses over 1 KB are gzip-compressed when the client sends `Accept-Encoding: gzip`.

**Customer rate limits** (15-minute window, `429 RATE_LIMITED` when exceeded). Diners on the restaurant Wi-Fi share one public IP, so the per-IP limits cover the whole dining room:

| Endpoint | Limit |
| --- | --- |
| `GET /customer/tables/:tableCode`, `GET /customer/menu` | 600 per IP |
| `POST /orders` | 120 per IP |
| `GET /orders/:orderRef` | 300 per IP and order, and 3000 per IP |
| `POST /orders/:orderRef/cancel` | 20 per IP and order, and 3000 per IP (shared with tracking) |

After a `429` the tracking page waits 30 seconds before polling again.

## GET `/api/customer/tables/:tableCode` — **Tested**

Returns an active dining table.

**Success:** `200`

```json
{
  "tableCode": "T01",
  "label": "Table 1"
}
```

**Error:** `404 TABLE_NOT_FOUND`

## GET `/api/customer/menu` — **Tested**

Returns active categories in display order and active menu items. Sold-out items remain visible with `isAvailable: false`. Cost and staff fields are never returned.

**Success:** `200`

```json
{
  "categories": [
    {
      "id": "uuid",
      "name": "Meals",
      "sortOrder": 1,
      "items": [
        {
          "id": "uuid",
          "name": "Chicken Adobo Rice Meal",
          "description": "Classic chicken adobo served with steamed rice.",
          "imageUrl": null,
          "price": 150,
          "isAvailable": true
        }
      ]
    }
  ]
}
```

## POST `/api/orders` — **Tested**

Creates a new order or returns the existing order for a repeated `idempotencyKey`.

**Body**

```json
{
  "tableCode": "T01",
  "idempotencyKey": "dev-order-001",
  "customerNotes": "No onions",
  "items": [
    {
      "menuItemId": "00000000-0000-4000-8000-000000000001",
      "quantity": 2,
      "notes": "Extra rice"
    }
  ]
}
```

Duplicate `menuItemId` lines are merged. Quantity is limited to 20 per merged menu item.

**Success:** `201` for a new order, `200` for an idempotent repeat

```json
{
  "orderRef": "ORD-20261122-0001",
  "orderStatus": "pending",
  "paymentStatus": "unpaid",
  "subtotal": 300,
  "total": 300,
  "expiresAt": "2026-11-22T03:00:00Z",
  "table": {
    "code": "T01",
    "label": "Table 1"
  },
  "items": [
    {
      "name": "Chicken Adobo Rice Meal",
      "quantity": 2,
      "unitPrice": 150,
      "lineTotal": 300,
      "notes": "Extra rice"
    }
  ]
}
```

**Errors**

- `400 VALIDATION_ERROR`: Invalid body or field value.
- `400 INVALID_REQUEST`: RPC-level invalid item or quantity structure.
- `404 TABLE_INVALID`: Table is unknown or inactive.
- `404 ITEM_MISSING`: A menu item no longer exists.
- `409 ITEM_INACTIVE`: A menu item is inactive.
- `409 ITEM_SOLD_OUT`: A menu item is sold out.
- `500 INTERNAL_ERROR`: Unexpected server failure.

## GET `/api/orders/:orderRef` — **Tested**

Returns the same customer-safe order shape plus status timestamps.

**Success:** `200`

```json
{
  "orderRef": "ORD-20261122-0001",
  "orderStatus": "pending",
  "paymentStatus": "unpaid",
  "subtotal": 300,
  "total": 300,
  "expiresAt": "2026-11-22T03:00:00Z",
  "table": {
    "code": "T01",
    "label": "Table 1"
  },
  "items": [
    {
      "name": "Chicken Adobo Rice Meal",
      "quantity": 2,
      "unitPrice": 150,
      "lineTotal": 300,
      "notes": "Extra rice"
    }
  ],
  "createdAt": "2026-11-22T02:40:00Z",
  "confirmedAt": null,
  "preparingAt": null,
  "readyAt": null,
  "completedAt": null,
  "realtimeTopic": "order-tracking:<sha256 of the tracking token>"
}
```

`realtimeTopic` is the public Supabase Realtime broadcast channel for this order. The `orders_broadcast_tracking_change` trigger (migration `20261129120000`) sends an `order_status_changed` event on it whenever the order or payment status changes. The tracking page refetches this endpoint on each event and polls every 5 seconds when realtime is unavailable (every 30 seconds while the channel is live).

Cancelled orders also return `cancelledAt`.

**Error:** `404 ORDER_NOT_FOUND`

## POST `/api/orders/:orderRef/cancel` — **Not yet tested against Supabase**

Lets the customer cancel their own order before paying. The tracking token must be sent in the `X-Order-Tracking-Token` header (the `?token=` query is not accepted here). Body is optional: `{ "reason": "..." }` (up to 200 characters).

**Success:** `200`

```json
{ "ok": true, "orderRef": "ORD-20261201-0001", "orderStatus": "cancelled", "paymentStatus": "unpaid", "cancelledAt": "...", "cancelReason": "Cancelled by customer" }
```

**Errors:** `400 VALIDATION_ERROR`, `403 ORDER_TRACKING_FORBIDDEN` (missing or malformed token), `404 ORDER_NOT_FOUND` (unknown order or wrong token), `409 CANCEL_NOT_ALLOWED` (already paid, expired or cancelled)

## POST `/api/menu/images` (admin) — **Not yet tested against Supabase**

Uploads one menu item photo to the public `menu-images` Storage bucket (migration `20261130100000_menu_images_bucket.sql`). The client resizes photos to at most 1200 px before sending.

Request:

```json
{ "dataUrl": "data:image/jpeg;base64,/9j/4AAQ..." }
```

Rules: JPEG, PNG or WebP only; at most 3 MB after decoding; the bytes must match the declared type. The route accepts bodies up to 5 MB.

Response `201`:

```json
{ "imageUrl": "https://<project>.supabase.co/storage/v1/object/public/menu-images/items/<uuid>.jpg", "path": "items/<uuid>.jpg" }
```

Save `imageUrl` on the item with `POST /api/menu/items` or `PUT /api/menu/items/:id`. Errors: `400 VALIDATION_ERROR`, `503 STORAGE_NOT_READY` (bucket missing), `502 IMAGE_UPLOAD_FAILED`.

## Staff photos — **Not yet tested against Supabase**

Requires migration `20261130110000_staff_photos.sql` (adds `staff_profiles.photo_url` and the public `staff-photos` bucket).

- `POST /api/staff/photos` (admin). Body `{ "dataUrl": "data:image/jpeg;base64,..." }`, same rules as menu photos (JPEG/PNG/WebP, 3 MB, bytes must match the type). Returns `201 { "photoUrl": "https://.../staff-photos/staff/<uuid>.jpg", "path": "staff/<uuid>.jpg" }`. Errors: `400 VALIDATION_ERROR`, `503 STAFF_PHOTOS_NOT_READY`, `502 IMAGE_UPLOAD_FAILED`.
- `POST /api/staff` and `PUT /api/staff/:id` accept `photoUrl`: an `http(s)` link or a site path starting with `/` (for example `/staff-photos/cashier.jpg`). `null` or `""` removes the photo.
- `GET /api/staff` records, the `staff` object from login, refresh, PIN switch and `GET /api/auth/me`, and `GET /api/auth/staff` rows now include `photoUrl` (null when unset). `GET /api/auth/staff` rows also include `hasPin`.

## Error Shape

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "quantity must be an integer from 1 to 20."
  }
}
```


---

## Staff authentication

Floor terminals use a shift model: one email and password sign-in starts a 6-hour shift, the screen locks after 10 idle minutes or a page reload and unlocks with the staff member's 4-digit PIN, and "Switch operator" hands the terminal to another staff member by PIN. The shift limit and lock are enforced in the browser (`client/src/features/auth/authClient.js`, `context/AuthContext.jsx`); the API enforces sign-in, roles and PIN checks.

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/auth/login` | None, 10 tries per 15 min per IP | `{ email, password }` → `{ accessToken, refreshToken, expiresAt, user, staff }` |
| `POST /api/auth/refresh` | None | `{ refreshToken }` → same shape as login |
| `GET /api/auth/me` | Any staff | `{ user, staff }` |
| `POST /api/auth/logout` | Any staff | Revokes the current session |
| `GET /api/auth/staff` | Any staff | Active staff for the switcher: `[{ id, fullName, role, photoUrl, hasPin }]` |
| `POST /api/auth/pin-switch` | Any staff, 15 tries per 5 min per IP | `{ pin, staffId }` → a new session for `staffId`, same shape as login plus `switchedAt` |
| `POST /api/auth/pin` | Any staff | `{ pin }` sets the caller's own PIN |

PIN rules: exactly 4 digits, stored as a bcrypt hash, never returned. `staffId` is required for a switch, and five wrong PINs for one staff member lock that member's PIN for 15 minutes. Errors: `400 INVALID_PIN`, `400 STAFF_REQUIRED`, `401 PIN_MISMATCH`, `401 INVALID_CREDENTIALS`, `403 STAFF_ACCOUNT_INACTIVE`, `429 RATE_LIMITED` / `PIN_RATE_LIMITED`.

Test accounts are created per environment in Supabase Auth and linked to `staff_profiles`. Their passwords and PINs are never committed.

## Owner management (admin)

All routes below require the `admin` role.

### Menu — `/api/menu`

| Endpoint | Body / query | Notes |
| --- | --- | --- |
| `GET /categories` | `?includeInactive=true` | `{ categories }` |
| `POST /categories`, `PUT /categories/:id` | `{ name, sortOrder?, isActive? }` | |
| `PATCH /categories/:id/status` | `{ isActive }` | |
| `DELETE /categories/:id` | | `409 CATEGORY_IN_USE` when items still use it |
| `GET /items` | `?categoryId=&includeInactive=` | `{ items }` |
| `POST /items`, `PUT /items/:id` | `{ categoryId, name, description?, imageUrl?, price, costPrice, isAvailable? }` | `imageUrl` must start with `http://`, `https://` or `/` |
| `PATCH /items/:id/availability` | `{ isAvailable }` | Sold-out toggle |
| `PATCH /items/:id/status` | `{ isActive }` | Archive or restore |
| `POST /images` | `{ dataUrl }` | See menu photos above |

### Tables — `/api/tables`

| Endpoint | Body | Notes |
| --- | --- | --- |
| `GET /` | | `{ tables }` |
| `POST /`, `PUT /:id` | `{ tableCode, label, isActive? }` | Codes are letters and digits; duplicates rejected |
| `PATCH /:id/status` | `{ isActive }` | Inactive tables reject customer orders |

### Staff — `/api/staff`

| Endpoint | Body | Notes |
| --- | --- | --- |
| `GET /` | | `{ staff: [{ id, fullName, email, role, isActive, photoUrl, hasPin, isLastActiveAdmin }] }` |
| `POST /` | `{ fullName, email, password, role, pinCode?, photoUrl?, isActive? }` | Password 6 to 128 characters; `409 STAFF_EMAIL_EXISTS` |
| `PUT /:id` | Any of the above except `email` | The last active admin cannot be demoted or deactivated |
| `PATCH /:id/status` | `{ isActive }` | |
| `POST /photos` | `{ dataUrl }` | See staff photos above |

### Inventory — `/api/inventory`

| Endpoint | Body / query | Notes |
| --- | --- | --- |
| `GET /suppliers`, `POST /suppliers`, `PATCH /suppliers/:id` | `{ name, contactName?, phone?, email?, isActive? }` | `GET` takes `?includeInactive=true` |
| `GET /ingredients`, `POST /ingredients`, `PATCH /ingredients/:id` | `{ name, baseUnit, onHandQuantity, parLevelQuantity, unitCost, leadTimeDays, supplierId?, isActive? }` | `baseUnit`: `g`, `ml`, `piece`, `pack`, `portion`; it and `onHandQuantity` are fixed after creation |
| `GET /menu-items/:menuItemId/recipe`, `PUT /menu-items/:menuItemId/recipe` | `{ items: [{ ingredientId, quantityPerServing }] }` | Replaces the whole recipe atomically |
| `POST /ingredients/:id/adjustments` | `{ reason, countedQuantity? , quantityDelta?, note? }` | `reason`: `physical_count`, `wastage`, `delivery_correction`, `manual_correction`; `countedQuantity` only for `physical_count` |
| `GET /ingredients/:id/adjustments` | | Ledger for one ingredient |
| `GET /consumption` | `?from=&to=` | Ingredient use from paid orders |

The owner Planning screen currently edits ingredients and recipes only; suppliers, adjustments and planning events are API-only for now.

---

## Cashier and Kitchen Endpoints

All require `Authorization: Bearer <access token>`. Order shapes for staff include `customerNotes` and status timestamps, never costs or tracking tokens. Order references are read from any text containing `ORD-YYYYMMDD-NNNN`, so a raw QR payload works.

### GET `/api/payments/pending` (admin, cashier)

Expires overdue unpaid orders, then returns up to 50 `pending` + `unpaid` orders, oldest first: `{ "orders": [ ... ] }`.

### GET `/api/payments/orders/:orderRef` (admin, cashier)

Looks up one order after a QR scan. Returns `{ "order": { ... }, "scannedAt": "<server time>" }`. Send `scannedAt` back with the payment to record cashier handling time.

**Errors:** `400 VALIDATION_ERROR`, `404 ORDER_NOT_FOUND`

### POST `/api/payments` (admin, cashier)

```json
{ "orderRef": "ORD-20261129-0001", "method": "cash", "amountTendered": 500, "scannedAt": "2026-11-29T08:00:00.000Z" }
```

GCash uses `"method": "gcash"` and `"referenceNumber"` (4-40 letters, digits or dashes) instead of `amountTendered`.

**Success:** `201`

```json
{ "ok": true, "orderRef": "ORD-20261129-0001", "method": "cash", "amount": 430, "amountTendered": 500, "changeGiven": 70, "handlingSeconds": 38, "confirmedAt": "..." }
```

**Errors:** `400 VALIDATION_ERROR`, `404 ORDER_NOT_FOUND`, `409 PAYMENT_NOT_ALLOWED`, `409 INSUFFICIENT_TENDERED`

### GET `/api/payments/manual-order/options` (admin, cashier)

Everything the counter needs to enter an order by hand: active tables and the same menu the customer page shows.

```json
{ "tables": [{ "code": "T01", "label": "Table 1" }], "categories": [{ "id": "...", "name": "Mains", "sortOrder": 1, "items": [{ "id": "...", "name": "Chicken Adobo", "description": null, "imageUrl": null, "price": 185, "isAvailable": true }] }] }
```

### POST `/api/payments/orders` (admin, cashier)

Creates an order for a customer who did not order from the table QR (manual order). The body and rules are the same as the customer `POST /api/orders`: `tableCode`, `idempotencyKey` (up to 100 characters), optional `customerNotes`, and 1-30 `items` of `{ menuItemId, quantity, notes? }`. It runs through `create_order()`, so prices come from the database and inactive or sold-out items are rejected. The server prefixes the key with `pos:`, so a cashier key never matches a customer order.

The order starts `pending` + `unpaid` like any QR order and reaches the kitchen only after `POST /api/payments`. Unpaid manual orders expire on the normal timer.

**Success:** `201` (or `200` when the same `idempotencyKey` is sent again) with `{ "order": { ...staff order shape }, "scannedAt": "<server time>" }`, the same shape as the order lookup, so the cashier can take payment straight away.

**Errors:** `400 VALIDATION_ERROR`, `404 TABLE_INVALID`, `404 ITEM_MISSING`, `409 ITEM_INACTIVE`, `409 ITEM_SOLD_OUT`

### POST `/api/payments/orders/:orderRef/cancel` (admin, cashier)

Cancels an order that is still `pending` and `unpaid` (wrong order, duplicate, customer left). Body is optional: `{ "reason": "Customer left" }` (up to 200 characters). The order moves to `cancelled`, and `cancelled_at`, `cancel_reason` and `cancelled_by` are recorded with a status history row. Paid orders cannot be cancelled; refunds are not in v1.

**Success:** `200` with the same shape as the customer cancel above (`cancelReason` defaults to "Cancelled by cashier").

**Errors:** `400 VALIDATION_ERROR`, `404 ORDER_NOT_FOUND`, `409 CANCEL_NOT_ALLOWED`

Staff order shapes now also include `cancelledAt` and `cancelReason`.

### GET `/api/kitchen/orders` (admin, kitchen)

Paid orders in `confirmed`, `preparing` or `ready`, oldest payment first: `{ "orders": [ ... ] }`.

### PATCH `/api/kitchen/:orderRef/status` (admin, kitchen)

Body `{ "status": "preparing" | "ready" | "completed" }`. Allowed moves: confirmed to preparing, preparing to ready, ready to completed.

**Errors:** `400 VALIDATION_ERROR`, `404 ORDER_NOT_FOUND`, `409 INVALID_STATUS_TRANSITION`, `409 UNPAID_ORDER`

### Unpaid-order expiry job

The server calls `expire_unpaid_orders()` every minute from `server/src/jobs/expire-unpaid-orders.job.js`, starting when it boots, so unpaid orders expire even when no cashier screen is open. The cashier endpoints and the customer order lookup also expire overdue orders on demand: they read first, and call `expire_unpaid_orders()` (then read again) only when a returned order is pending, unpaid and past `expires_at`. `pg_cron` runs the same function every minute. Also, `cancel_unpaid_order()` does the same before it checks the order.

### Realtime

`20261129100000_cashier_kitchen_realtime.sql` adds `public.orders` to the `supabase_realtime` publication with a SELECT policy for active staff. The cashier and kitchen screens subscribe to `postgres_changes` on `orders` using the staff access token and refetch from the endpoints above on each event. They poll every 10 seconds when realtime is unavailable.

---

## Analytics Endpoints

> Implemented in `server/src/modules/analytics/`. All endpoints require an `admin` Bearer token. They read orders, order items, payments, tables, menu items, and staff profiles from Supabase and compute every KPI on the server. The client keeps the static preview fixtures (`analyticsPreviewData.js`) for the Preview toggle only.

**Common query parameters** (all endpoints):

| Param | Type | Required | Notes |
| --- | --- | --- | --- |
| `from` | `YYYY-MM-DD` | Yes | Inclusive start date (Asia/Manila) |
| `to` | `YYYY-MM-DD` | Yes | Inclusive end date |
| `tz` | string | Auto | Always `Asia/Manila` (injected by client) |
| `categoryId` | UUID | No | Filter by menu category |
| `paymentMethod` | `cash`\|`gcash`\|`online` | No | Filter by payment method |

**Business rules:**
- Only orders with `payment_status = 'paid'` and `order_status != 'cancelled'` are included in monetary KPIs.
- "Gross Profit" = `line_total - (unit_cost × quantity)` per order item. Never use "net profit."
- All date bucketing uses Asia/Manila timezone (`UTC+8`). An order belongs to the day and hour of its `created_at`.
- With a `categoryId` filter, an order counts only if it contains an item from that category, and its sales, COGS, and gross profit include only those items.
- With a `paymentMethod` filter, only orders paid with that method are included.
- The comparison period is the same number of days immediately before `from`.
- `deltasPct.grossMarginPct` is the change in **percentage points**; the other deltas are relative percent changes. A delta is `null` when the comparison value is zero.
- Date ranges are limited to 366 days. Invalid params return `400 VALIDATION_ERROR` (or `400 INVALID_DATE_RANGE` when `from` is after `to`).

### GET `/api/analytics/summary`

Returns KPI aggregates and period-over-period deltas.

**Additional params:** `compare=true` to include comparison period deltas.

**Response `200`:**

```json
{
  "range": { "from": "2026-11-19", "to": "2026-11-25", "timezone": "Asia/Manila" },
  "comparisonRange": { "from": "2026-11-12", "to": "2026-11-18" },
  "kpis": {
    "grossSales": 84250.00,
    "grossProfit": 52180.00,
    "grossMarginPct": 61.93,
    "cogs": 32070.00,
    "paidOrdersCount": 248,
    "averageOrderValue": 339.72,
    "cancelledOrExpiredCount": 11
  },
  "deltasPct": {
    "grossSales": 12.4,
    "grossProfit": 14.1,
    "grossMarginPct": 0.92,
    "paidOrdersCount": 8.3,
    "averageOrderValue": 3.8
  },
  "paymentBreakdown": [
    { "method": "cash", "orderCount": 146, "amount": 47950.00, "sharePct": 56.91 },
    { "method": "gcash", "orderCount": 102, "amount": 36300.00, "sharePct": 43.09 }
  ]
}
```

### GET `/api/analytics/trends`

Returns time-bucketed sales series and peak-hour distribution.

**Additional params:** `granularity=day|hour` (default: `day`; auto-switches to `hour` when `from === to`).

**Response `200`:**

```json
{
  "granularity": "day",
  "salesSeries": [
    {
      "bucket": "2026-11-19",
      "label": "Nov 19",
      "grossSales": 11200.00,
      "grossProfit": 6940.00,
      "grossMarginPct": 61.96,
      "orderCount": 34,
      "previousGrossSales": 9850.00,
      "previousGrossProfit": 6010.00
    }
  ],
  "peakHours": [
    { "hour": 12, "hourLabel": "12:00", "orderCount": 42, "grossSales": 14280.00, "grossProfit": 8840.00, "isPeak": true }
  ]
}
```

### GET `/api/analytics/menu-engineering`

Returns menu performance matrix with BCG-style quadrant classification.

**Additional params:** `limit=N` (top N items), `includeArchived=true`.

Items are sorted by gross profit, highest first. All active menu items are listed, including ones with no sales in range (they use current price and cost for unit gross profit). Archived items appear when they sold in range or when `includeArchived=true`. Items with zero units sold are never classified as popular.

**Quadrant rules:**
- **Star:** popularity ≥ avg AND unit gross profit ≥ avg
- **Plowhorse:** popularity ≥ avg AND unit gross profit < avg
- **Puzzle:** popularity < avg AND unit gross profit ≥ avg
- **Dog:** popularity < avg AND unit gross profit < avg

**Response `200`:**

```json
{
  "benchmarks": {
    "avgPopularityUnits": 28.5,
    "avgUnitGrossProfit": 86.4,
    "avgGrossMarginPct": 62.1,
    "totalUnitsSold": 371,
    "totalGrossSales": 84250.00,
    "totalGrossProfit": 52180.00
  },
  "quadrantCounts": { "star": 4, "plowhorse": 3, "puzzle": 3, "dog": 3 },
  "items": [
    {
      "menuItemId": "uuid",
      "itemName": "Chicken Adobo Rice Meal",
      "categoryId": "uuid",
      "categoryName": "Meals",
      "isActive": true,
      "isAvailable": true,
      "unitsSold": 68,
      "grossSales": 10200.00,
      "cogs": 3740.00,
      "grossProfit": 6460.00,
      "unitGrossProfit": 95.00,
      "grossMarginPct": 63.33,
      "quadrant": "star"
    }
  ]
}
```

### GET `/api/analytics/performance`

Returns cashier, kitchen pipeline, and table performance metrics.

**Response `200`:**

```json
{
  "cashier": {
    "avgHandlingSeconds": 42,
    "medianHandlingSeconds": 38,
    "paymentsConfirmedCount": 248,
    "byCashier": [
      {
        "staffId": "uuid",
        "fullName": "Cashier Staff",
        "confirmedCount": 248,
        "totalAmount": 84250.00,
        "avgHandlingSeconds": 42,
        "cashCount": 146,
        "gcashCount": 102,
        "onlineCount": 0
      }
    ]
  },
  "kitchen": {
    "avgQueueWaitSeconds": 65,
    "avgPrepSeconds": 480,
    "avgFulfillmentSeconds": 720,
    "completedOrdersCount": 237,
    "activeInKitchenCount": 3
  },
  "tables": {
    "byTable": [
      {
        "tableId": "uuid",
        "tableCode": "T01",
        "label": "Table 1",
        "orderCount": 32,
        "grossSales": 10860.00,
        "grossProfit": 6730.00,
        "averageOrderValue": 339.38
      }
    ]
  },
  "orderOutcomes": { "completed": 237, "cancelled": 5, "expired": 6, "inProgress": 11 }
}
```

### GET `/api/analytics/recent-orders`

Returns paginated recent orders for the audit table.

**Additional params:** `limit=N` (default 8), `offset=N`.

**Response `200`:**

```json
{
  "orders": [
    {
      "id": "uuid",
      "orderRef": "ORD-20261125-0038",
      "tableCode": "T03",
      "tableLabel": "Table 3",
      "orderStatus": "completed",
      "paymentStatus": "paid",
      "paymentMethod": "cash",
      "itemCount": 3,
      "total": 430.00,
      "grossProfit": 266.00,
      "grossMarginPct": 61.86,
      "handlingSeconds": 35,
      "createdAt": "2026-11-25T15:22:00+08:00",
      "confirmedAt": "2026-11-25T15:23:10+08:00",
      "completedAt": "2026-11-25T15:35:00+08:00"
    }
  ],
  "pagination": { "total": 38, "limit": 8, "offset": 0 }
}
```

### Error Codes

| Code | Meaning |
| --- | --- |
| `401` | Missing or expired authentication token |
| `403` | User does not have admin role |
| `404` / `501` | Analytics module not deployed on this server (triggers preview offer in UI) |
| `400` | Invalid query parameters (bad dates, unknown filter) |
| `500` | Unexpected server error |

---

## Owner AI Advisor Endpoints (Dev 2)

All `/api/ai/*` endpoints require a valid Bearer token with `admin` role (`authenticate`, `requireRoles("admin")`) and are rate-limited to 30 requests/minute per staff account.

AI calls go through a provider chain: `GEMINI_MODEL`, then the optional OpenAI-compatible backup (`AI_BACKUP_API_KEY`), then `GEMINI_FALLBACK_MODEL`. A provider that is rate limited, misconfigured, or times out twice in a row is skipped for a cooldown, so other owners do not wait on it. When no provider answers within about 24 seconds, the endpoints still return `200` with a deterministic answer built from verified data (`meta.source: "fallback"`, `meta.fallbackReason` says why, for example `GEMINI_RATE_LIMITED`, `AI_BUSY`, `AI_PROVIDERS_COOLING_DOWN`, `AI_DAILY_BUDGET_EXHAUSTED`, `AI_UNSAFE_OUTPUT`, `AI_NOT_CONFIGURED`).

### `GET /api/ai/status`
Returns server AI readiness and provider health without exposing any API key. Counters are per server process and reset on restart.

**Response `200`:**
```json
{
  "configured": true,
  "model": "gemini-2.5-flash",
  "mode": "ai",
  "cacheEntries": 2,
  "providers": [
    { "name": "gemini", "kind": "gemini", "model": "gemini-2.5-flash", "configured": true, "available": false, "cooldownSeconds": 34, "lastErrorCode": "GEMINI_RATE_LIMITED", "lastErrorAt": "2026-12-05T08:10:00.000Z", "requests": 40, "failures": 3, "tokens": 31000 },
    { "name": "openrouter", "kind": "backup", "model": "baidu/ernie-5.5-flash-preview:free", "configured": true, "available": true, "cooldownSeconds": 0, "lastErrorCode": null, "lastErrorAt": null, "requests": 3, "failures": 0, "tokens": 2400 }
  ],
  "usage": { "day": "2026-12-05", "requests": 43, "tokens": 33400, "dailyTokenBudget": null },
  "concurrency": { "active": 1, "queued": 0, "max": 8 }
}
```

`meta` on briefing, forecast, Q&A, and planning responses: `source` is `"gemini"`, `"backup"`, or `"fallback"`; `provider` names the provider that answered (for example `gemini-fallback` or `openrouter`); `model` is the model that answered (with an OpenRouter fallback list, whichever model in the list replied).

### `POST /api/ai/briefing`
Returns verified backend KPIs, anomaly flags, and a Gemini-generated (or deterministic fallback) executive briefing.

**Request Body:**
```json
{
  "from": "2026-11-19",
  "to": "2026-11-25",
  "tz": "Asia/Manila",
  "compare": true,
  "categoryId": "all",
  "paymentMethod": "all",
  "sourceMode": "preview",
  "forceRefresh": false
}
```

**Response `200`:**
- `facts`: `{ range, kpis, deltasPct, anomalies: { cancellationRatePct, flags[] }, performance }`
- `interpretation`: `{ summary, alerts[], watchItems[] }`
- `meta`: `{ source: "gemini" | "backup" | "fallback", fallbackReason?, provider?, model, generatedAt, cached, sourceMode }`

### `POST /api/ai/forecast`
Returns backend baseline projections (`horizonDays`: 1–30, default 7) and read-only menu/promo recommendations.

**Response `200`:**
- `facts`: `{ range, forecast: { horizonDays, observedDays, expectedOrders, expectedGrossSales, expectedGrossProfit, expectedGrossMarginPct, peakHours[] }, menuEngineering }`

### Inventory planning (admin only)

All planning and planning-event endpoints require an authenticated `admin`; other
staff roles receive `403 ROLE_FORBIDDEN`.

- `GET/POST /api/advisor/planning-events` lists overlapping events (`?from=YYYY-MM-DD&to=YYYY-MM-DD`) or creates `{ title, eventType, startsOn, endsOn, demandAdjustmentPct, note? }`.
- `PATCH/DELETE /api/advisor/planning-events/:id` updates or removes an event. `eventType` is `promotion`, `holiday`, `closure`, or `large_order`; demand adjustment is `-100` through `500`, and closures must use `-100`.
- `POST /api/ai/planning` accepts `{ horizonDays: 30|60|90, tz: "Asia/Manila", sourceMode?: "live"|"preview", forceRefresh?: boolean }`. It returns deterministic `facts` (forecast, daily prep, supplier-grouped restock, alerts, and setup warnings), a deterministic interpretation, and cache metadata.
- `POST /api/ai/planning/recommendations/:key/acknowledgements` records an optional `{ note }` without changing the recommendation or its calculation.
- `GET /api/ai/planning/export?type=prep|purchase&date=YYYY-MM-DD&horizonDays=30|60|90` returns CSV. `horizonDays` defaults to 30; pass the horizon the owner is viewing, or a prep date past that horizon exports an empty sheet. Prep exports menu item, forecast, target, and direction; purchase exports supplier, quantities, lead-time requirements, and estimated cost.

Validation errors use `400 VALIDATION_ERROR`; unavailable event IDs use `404 PLANNING_EVENT_NOT_FOUND`. Missing inventory configuration is returned in `facts.setupWarnings`, not as a server error.
- `interpretation`: `{ outlookSummary, peakHourAdvice, recommendations[] }`
- `meta`: `{ source: "gemini" | "backup" | "fallback", fallbackReason?, provider?, model, generatedAt, cached, sourceMode }`

### `POST /api/ai/qna`
Owner-only Q&A grounded in verified metrics. Validates `question` (required, max 500 chars). `history` keeps the last 8 messages, starting with an owner turn; earlier answers are cut to 1,500 characters. A first question (empty `history`) with the same filter and wording is answered from a 5-minute cache shared by all owners; fallback answers are not cached. Answers that use net profit or net margin wording are replaced with the fallback. A bare greeting, thanks, or "what can you do" gets a fixed reply listing the topics it can answer, with `meta.source: "builtin"`, `dataUsed: null`, and no model call.

**Response `200`:**
- `answer`: Plain text (Markdown removed; may contain line breaks and `•` bullets) using gross profit / gross margin terminology.
- `dataUsed`: Verified metrics given to the model: `{ range, comparisonRange, kpis, deltasPct, anomalies, paymentBreakdown, peakHours (busiest 6), menuEngineering, performance: { cashier, kitchen, orderOutcomes } }`. `deltasPct.grossMarginPct` is in percentage points; other deltas are percent changes.
- `meta`: `{ source: "gemini" | "backup" | "fallback", fallbackReason?, provider?, model, generatedAt, cached, sourceMode }`

### AI Error Codes
- `400 INVALID_DATE_RANGE` / `QUESTION_REQUIRED` / `QUESTION_TOO_LONG`
- `401 AUTH_TOKEN_MISSING` / `AUTH_TOKEN_INVALID`
- `403 ROLE_FORBIDDEN`
- `429 RATE_LIMITED`
- `501 ANALYTICS_NOT_READY` (only when the AI service is created without an analytics adapter, as in unit tests; the server wires in the live analytics module)
