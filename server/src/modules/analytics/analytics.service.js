// Business logic and data access for the analytics module.
//
// Data flow: `loadDataset()` reads raw orders (with items, payment, and table)
// from Supabase for a Manila-local date range, and the pure `compute*`
// functions turn that dataset into the response shapes documented in
// docs/API.md ("Analytics Endpoints"). Keeping the math in pure functions lets
// tests run against fixtures without a database.
//
// Business rules (see docs/API.md):
// - Monetary KPIs only count orders with payment_status = 'paid' whose
//   order_status is not cancelled/expired.
// - Gross profit = line_total - unit_cost * quantity, from order_items
//   snapshots taken at order time.
// - Orders are placed in a date/hour bucket by created_at in Asia/Manila (UTC+8,
//   no daylight saving time).
import { supabase } from "../../config/supabase.js";
import { createAuthError } from "../../lib/errors.js";

export const TIMEZONE = "Asia/Manila";
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const PAGE_SIZE = 1000;
const PAGE_CONCURRENCY = 4;
const DATASET_TTL_MS = 15 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAYMENT_METHODS = new Set(["cash", "gcash", "online"]);
const EXCLUDED_STATUSES = new Set(["cancelled", "expired"]);
const IN_PROGRESS_STATUSES = new Set(["pending", "confirmed", "preparing", "ready"]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const num = (value) => Number(value ?? 0) || 0;
const round2 = (value) => Math.round(num(value) * 100) / 100;
const pct = (part, whole) => (whole > 0 ? round2((part / whole) * 100) : 0);
const pad2 = (n) => String(n).padStart(2, "0");

function deltaPct(current, previous) {
  if (!previous) return null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}

function average(values) {
  if (!values.length) return 0;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

function secondsBetween(start, end) {
  if (!start || !end) return null;
  const seconds = (new Date(end) - new Date(start)) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/** Supabase returns one-to-one embeds as an object, one-to-many as an array. */
function one(embed) {
  return Array.isArray(embed) ? embed[0] ?? null : embed ?? null;
}

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(dateStr, days) {
  return new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysInclusive(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** Manila-local calendar date and hour for a timestamp. */
export function manilaParts(isoTimestamp) {
  const local = new Date(new Date(isoTimestamp).getTime() + MANILA_OFFSET_MS);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours() };
}

/** UTC ISO bounds [start, end) covering whole Manila days from..to. */
export function manilaRangeToUtc(from, to) {
  return {
    startIso: new Date(Date.parse(`${from}T00:00:00Z`) - MANILA_OFFSET_MS).toISOString(),
    endIso: new Date(Date.parse(`${addDays(to, 1)}T00:00:00Z`) - MANILA_OFFSET_MS).toISOString(),
  };
}

/** The same-length period immediately before from..to. */
export function previousRange(from, to) {
  const length = daysInclusive(from, to);
  return { from: addDays(from, -length), to: addDays(from, -1) };
}

function dayLabel(dateStr) {
  const [, month, day] = dateStr.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}`;
}

function parseBool(value) {
  return value === true || value === "true" || value === "1";
}

function parseIntParam(value, { name, fallback, min, max }) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw createAuthError(400, "VALIDATION_ERROR", `${name} must be an integer from ${min} to ${max}.`);
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Query validation
// ---------------------------------------------------------------------------

/**
 * Validate and normalize analytics query params. Accepts the `"all"` sentinel
 * for categoryId/paymentMethod so the AI module can pass its filter through.
 */
export function parseAnalyticsQuery(query = {}) {
  const { from, to } = query;
  if (!isValidDate(from) || !isValidDate(to)) {
    throw createAuthError(400, "VALIDATION_ERROR", "from and to must be valid dates in YYYY-MM-DD format.");
  }
  if (from > to) {
    throw createAuthError(400, "INVALID_DATE_RANGE", "`from` date must be on or before `to` date.");
  }
  if (daysInclusive(from, to) > MAX_RANGE_DAYS) {
    throw createAuthError(400, "VALIDATION_ERROR", `Date range cannot exceed ${MAX_RANGE_DAYS} days.`);
  }
  if (query.tz !== undefined && query.tz !== "" && query.tz !== TIMEZONE) {
    throw createAuthError(400, "VALIDATION_ERROR", `Only the ${TIMEZONE} timezone is supported.`);
  }

  let categoryId = null;
  if (query.categoryId !== undefined && query.categoryId !== "" && query.categoryId !== "all") {
    if (!UUID_RE.test(String(query.categoryId))) {
      throw createAuthError(400, "VALIDATION_ERROR", "categoryId must be a UUID.");
    }
    categoryId = String(query.categoryId);
  }

  let paymentMethod = null;
  if (query.paymentMethod !== undefined && query.paymentMethod !== "" && query.paymentMethod !== "all") {
    if (!PAYMENT_METHODS.has(query.paymentMethod)) {
      throw createAuthError(400, "VALIDATION_ERROR", "paymentMethod must be cash, gcash, or online.");
    }
    paymentMethod = query.paymentMethod;
  }

  let granularity = from === to ? "hour" : "day";
  if (query.granularity !== undefined && query.granularity !== "") {
    if (query.granularity !== "day" && query.granularity !== "hour") {
      throw createAuthError(400, "VALIDATION_ERROR", "granularity must be day or hour.");
    }
    granularity = query.granularity;
  }

  return {
    from,
    to,
    categoryId,
    paymentMethod,
    granularity,
    compare: parseBool(query.compare),
    includeArchived: parseBool(query.includeArchived),
    limit: parseIntParam(query.limit, { name: "limit", fallback: null, min: 1, max: 200 }),
    offset: parseIntParam(query.offset, { name: "offset", fallback: 0, min: 0, max: 100000 }),
  };
}

// ---------------------------------------------------------------------------
// Dataset preparation (filters + per-order money)
// ---------------------------------------------------------------------------

/**
 * Apply category/payment filters and compute per-order money for the items
 * that survive the category filter. Returns orders with derived fields.
 */
export function prepareOrders(rawOrders, { categoryId = null, paymentMethod = null, menuItems = [] } = {}) {
  const categoryByItem = new Map(menuItems.map((item) => [item.id, item.category_id]));
  const prepared = [];

  for (const order of rawOrders || []) {
    const payment = one(order.payments);
    if (paymentMethod && payment?.method !== paymentMethod) continue;

    const allItems = order.order_items || [];
    const items = categoryId
      ? allItems.filter((item) => categoryByItem.get(item.menu_item_id) === categoryId)
      : allItems;
    if (categoryId && items.length === 0) continue;

    let sales = 0;
    let cogs = 0;
    let units = 0;
    for (const item of items) {
      sales += num(item.line_total);
      cogs += num(item.unit_cost) * num(item.quantity);
      units += num(item.quantity);
    }

    const { date, hour } = manilaParts(order.created_at);
    prepared.push({
      ...order,
      payment,
      table: one(order.dining_tables),
      items,
      date,
      hour,
      sales: round2(sales),
      cogs: round2(cogs),
      grossProfit: round2(sales - cogs),
      units,
      isPaidSale: order.payment_status === "paid" && !EXCLUDED_STATUSES.has(order.order_status),
    });
  }
  return prepared;
}

function totals(orders) {
  const paid = orders.filter((o) => o.isPaidSale);
  const grossSales = round2(paid.reduce((s, o) => s + o.sales, 0));
  const cogs = round2(paid.reduce((s, o) => s + o.cogs, 0));
  const grossProfit = round2(grossSales - cogs);
  return {
    grossSales,
    grossProfit,
    grossMarginPct: pct(grossProfit, grossSales),
    cogs,
    paidOrdersCount: paid.length,
    averageOrderValue: paid.length ? round2(grossSales / paid.length) : 0,
    cancelledOrExpiredCount: orders.filter((o) => EXCLUDED_STATUSES.has(o.order_status)).length,
  };
}

// ---------------------------------------------------------------------------
// Pure computations — one per endpoint
// ---------------------------------------------------------------------------

export function computeSummary({ orders, previousOrders = null, range, comparisonRange = null }) {
  const kpis = totals(orders);
  const result = { range: { ...range, timezone: TIMEZONE }, kpis };

  if (previousOrders && comparisonRange) {
    const prev = totals(previousOrders);
    result.comparisonRange = comparisonRange;
    result.deltasPct = {
      grossSales: deltaPct(kpis.grossSales, prev.grossSales),
      grossProfit: deltaPct(kpis.grossProfit, prev.grossProfit),
      // Margin is already a percentage, so its delta is in percentage points.
      grossMarginPct: prev.grossSales ? round2(kpis.grossMarginPct - prev.grossMarginPct) : null,
      paidOrdersCount: deltaPct(kpis.paidOrdersCount, prev.paidOrdersCount),
      averageOrderValue: deltaPct(kpis.averageOrderValue, prev.averageOrderValue),
    };
  }

  const byMethod = new Map();
  for (const order of orders) {
    if (!order.isPaidSale) continue;
    const method = order.payment?.method || "unrecorded";
    const entry = byMethod.get(method) || { method, orderCount: 0, amount: 0 };
    entry.orderCount += 1;
    entry.amount += order.sales;
    byMethod.set(method, entry);
  }
  result.paymentBreakdown = [...byMethod.values()]
    .map((e) => ({ ...e, amount: round2(e.amount), sharePct: pct(e.amount, kpis.grossSales) }))
    .sort((a, b) => b.amount - a.amount);

  return result;
}

function bucketKeys(range, granularity, orders, previousOrders) {
  const days = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.push(d);
  if (granularity === "day") return days.map((d) => ({ key: d, label: dayLabel(d) }));

  // Hourly: show the span of hours that had any order in either period.
  const hours = [...orders, ...(previousOrders || [])].map((o) => o.hour);
  if (!hours.length) return [];
  const minHour = Math.min(...hours);
  const maxHour = Math.max(...hours);
  const keys = [];
  for (const d of days) {
    for (let h = minHour; h <= maxHour; h += 1) {
      const hh = `${pad2(h)}:00`;
      keys.push({ key: `${d}T${hh}`, label: days.length === 1 ? hh : `${dayLabel(d)} ${hh}` });
    }
  }
  return keys;
}

function bucketOf(order, granularity) {
  return granularity === "day" ? order.date : `${order.date}T${pad2(order.hour)}:00`;
}

export function computeTrends({ orders, previousOrders = null, range, comparisonRange = null, granularity }) {
  const sumInto = (map, key, order) => {
    const e = map.get(key) || { grossSales: 0, grossProfit: 0, orderCount: 0 };
    e.grossSales += order.sales;
    e.grossProfit += order.grossProfit;
    e.orderCount += 1;
    map.set(key, e);
  };

  const current = new Map();
  for (const o of orders) if (o.isPaidSale) sumInto(current, bucketOf(o, granularity), o);

  // Previous-period buckets are aligned to current buckets by shifting dates.
  const previous = new Map();
  if (previousOrders && comparisonRange) {
    const shiftDays = daysInclusive(comparisonRange.from, range.from) - 1;
    for (const o of previousOrders) {
      if (!o.isPaidSale) continue;
      sumInto(previous, bucketOf({ ...o, date: addDays(o.date, shiftDays) }, granularity), o);
    }
  }

  const salesSeries = bucketKeys(range, granularity, orders, previousOrders).map(({ key, label }) => {
    const c = current.get(key) || { grossSales: 0, grossProfit: 0, orderCount: 0 };
    const point = {
      bucket: key,
      label,
      grossSales: round2(c.grossSales),
      grossProfit: round2(c.grossProfit),
      grossMarginPct: pct(c.grossProfit, c.grossSales),
      orderCount: c.orderCount,
    };
    if (previousOrders) {
      const p = previous.get(key) || { grossSales: 0, grossProfit: 0 };
      point.previousGrossSales = round2(p.grossSales);
      point.previousGrossProfit = round2(p.grossProfit);
    }
    return point;
  });

  return { granularity, salesSeries, peakHours: computePeakHours(orders) };
}

/**
 * Hour-of-day distribution of paid orders. An hour is a peak when its order
 * count is the busiest hour or at least 25% above the average active hour.
 */
export function computePeakHours(orders) {
  const byHour = new Map();
  for (const o of orders) {
    if (!o.isPaidSale) continue;
    const e = byHour.get(o.hour) || { orderCount: 0, grossSales: 0, grossProfit: 0 };
    e.orderCount += 1;
    e.grossSales += o.sales;
    e.grossProfit += o.grossProfit;
    byHour.set(o.hour, e);
  }
  if (!byHour.size) return [];
  const counts = [...byHour.values()].map((e) => e.orderCount);
  const max = Math.max(...counts);
  const mean = counts.reduce((s, c) => s + c, 0) / counts.length;
  return [...byHour.entries()]
    .sort(([a], [b]) => a - b)
    .map(([hour, e]) => ({
      hour,
      hourLabel: `${pad2(hour)}:00`,
      orderCount: e.orderCount,
      grossSales: round2(e.grossSales),
      grossProfit: round2(e.grossProfit),
      isPeak: e.orderCount === max || e.orderCount >= mean * 1.25,
    }));
}

/**
 * Menu engineering matrix. Every active menu item (plus archived ones when
 * requested, or any archived item that still sold in range) is classified
 * against the average units sold and average unit gross profit.
 */
export function computeMenuEngineering({ orders, menuItems = [], categoryId = null, includeArchived = false, limit = null }) {
  const stats = new Map();
  for (const order of orders) {
    if (!order.isPaidSale) continue;
    for (const item of order.items) {
      const e = stats.get(item.menu_item_id) || { unitsSold: 0, grossSales: 0, cogs: 0, name: item.item_name };
      e.unitsSold += num(item.quantity);
      e.grossSales += num(item.line_total);
      e.cogs += num(item.unit_cost) * num(item.quantity);
      stats.set(item.menu_item_id, e);
    }
  }

  const menuById = new Map(menuItems.map((m) => [m.id, m]));
  const ids = new Set(stats.keys());
  for (const m of menuItems) {
    if (categoryId && m.category_id !== categoryId) continue;
    if (m.is_active || includeArchived) ids.add(m.id);
  }

  const rows = [...ids].map((id) => {
    const m = menuById.get(id);
    const s = stats.get(id) || { unitsSold: 0, grossSales: 0, cogs: 0, name: null };
    const grossSales = round2(s.grossSales);
    const cogs = round2(s.cogs);
    const grossProfit = round2(grossSales - cogs);
    // Unsold items use their current price/cost so their margin is still meaningful.
    const unitGrossProfit = s.unitsSold
      ? round2(grossProfit / s.unitsSold)
      : round2(num(m?.price) - num(m?.cost_price));
    const grossMarginPct = s.unitsSold ? pct(grossProfit, grossSales) : pct(unitGrossProfit, num(m?.price));
    return {
      menuItemId: id,
      itemName: m?.name ?? s.name ?? "Unknown item",
      categoryId: m?.category_id ?? null,
      categoryName: one(m?.menu_categories)?.name ?? null,
      isActive: m?.is_active ?? false,
      isAvailable: m?.is_available ?? false,
      unitsSold: s.unitsSold,
      grossSales,
      cogs,
      grossProfit,
      unitGrossProfit,
      grossMarginPct,
    };
  });

  const n = rows.length;
  const totalUnitsSold = rows.reduce((sum, r) => sum + r.unitsSold, 0);
  const totalGrossSales = round2(rows.reduce((sum, r) => sum + r.grossSales, 0));
  const totalGrossProfit = round2(rows.reduce((sum, r) => sum + r.grossProfit, 0));
  const avgPopularityUnits = n ? round2(totalUnitsSold / n) : 0;
  const avgUnitGrossProfit = n ? round2(rows.reduce((sum, r) => sum + r.unitGrossProfit, 0) / n) : 0;

  const quadrantCounts = { star: 0, plowhorse: 0, puzzle: 0, dog: 0 };
  for (const row of rows) {
    const popular = row.unitsSold >= avgPopularityUnits && row.unitsSold > 0;
    const profitable = row.unitGrossProfit >= avgUnitGrossProfit;
    row.quadrant = popular ? (profitable ? "star" : "plowhorse") : profitable ? "puzzle" : "dog";
    quadrantCounts[row.quadrant] += 1;
  }

  rows.sort((a, b) => b.grossProfit - a.grossProfit || b.unitsSold - a.unitsSold || a.itemName.localeCompare(b.itemName));

  return {
    benchmarks: {
      avgPopularityUnits,
      avgUnitGrossProfit,
      avgGrossMarginPct: pct(totalGrossProfit, totalGrossSales),
      totalUnitsSold,
      totalGrossSales,
      totalGrossProfit,
    },
    quadrantCounts,
    items: limit ? rows.slice(0, limit) : rows,
  };
}

export function computePerformance({ orders, staff = [] }) {
  const staffName = new Map(staff.map((s) => [s.id, s.full_name]));

  // Cashier metrics come from payment records of paid orders.
  const handling = [];
  const byCashier = new Map();
  let paymentsConfirmedCount = 0;
  for (const o of orders) {
    if (!o.isPaidSale || !o.payment) continue;
    paymentsConfirmedCount += 1;
    const p = o.payment;
    const seconds = p.handling_seconds == null ? null : num(p.handling_seconds);
    if (seconds != null) handling.push(seconds);
    const id = p.confirmed_by || "unknown";
    const e = byCashier.get(id) || { staffId: id, fullName: staffName.get(id) || "Unknown staff", confirmedCount: 0, totalAmount: 0, handling: [], cashCount: 0, gcashCount: 0, onlineCount: 0 };
    e.confirmedCount += 1;
    e.totalAmount += o.sales;
    if (seconds != null) e.handling.push(seconds);
    if (p.method === "cash") e.cashCount += 1;
    else if (p.method === "gcash") e.gcashCount += 1;
    else if (p.method === "online") e.onlineCount += 1;
    byCashier.set(id, e);
  }

  // Kitchen pipeline: confirmed -> preparing -> ready -> completed.
  const queue = [];
  const prep = [];
  const fulfillment = [];
  for (const o of orders) {
    const q = secondsBetween(o.confirmed_at, o.preparing_at);
    const pr = secondsBetween(o.preparing_at, o.ready_at);
    const f = secondsBetween(o.confirmed_at, o.completed_at);
    if (q != null) queue.push(q);
    if (pr != null) prep.push(pr);
    if (f != null) fulfillment.push(f);
  }

  const byTable = new Map();
  for (const o of orders) {
    if (!o.isPaidSale) continue;
    const t = o.table || {};
    const id = t.id || o.table_id;
    const e = byTable.get(id) || { tableId: id, tableCode: t.table_code ?? null, label: t.label ?? null, orderCount: 0, grossSales: 0, grossProfit: 0 };
    e.orderCount += 1;
    e.grossSales += o.sales;
    e.grossProfit += o.grossProfit;
    byTable.set(id, e);
  }

  const outcomes = { completed: 0, cancelled: 0, expired: 0, inProgress: 0 };
  for (const o of orders) {
    if (o.order_status === "completed") outcomes.completed += 1;
    else if (o.order_status === "cancelled") outcomes.cancelled += 1;
    else if (o.order_status === "expired") outcomes.expired += 1;
    else if (IN_PROGRESS_STATUSES.has(o.order_status)) outcomes.inProgress += 1;
  }

  return {
    cashier: {
      avgHandlingSeconds: average(handling),
      medianHandlingSeconds: median(handling),
      paymentsConfirmedCount,
      byCashier: [...byCashier.values()]
        .map(({ handling: h, ...e }) => ({ ...e, totalAmount: round2(e.totalAmount), avgHandlingSeconds: average(h) }))
        .sort((a, b) => b.confirmedCount - a.confirmedCount),
    },
    kitchen: {
      avgQueueWaitSeconds: average(queue),
      avgPrepSeconds: average(prep),
      avgFulfillmentSeconds: average(fulfillment),
      completedOrdersCount: outcomes.completed,
      activeInKitchenCount: orders.filter((o) => o.order_status === "confirmed" || o.order_status === "preparing").length,
    },
    tables: {
      byTable: [...byTable.values()]
        .map((e) => ({ ...e, grossSales: round2(e.grossSales), grossProfit: round2(e.grossProfit), averageOrderValue: e.orderCount ? round2(e.grossSales / e.orderCount) : 0 }))
        .sort((a, b) => String(a.tableCode).localeCompare(String(b.tableCode), undefined, { numeric: true })),
    },
    orderOutcomes: outcomes,
  };
}

function toManilaIso(ts) {
  if (!ts) return null;
  const local = new Date(new Date(ts).getTime() + MANILA_OFFSET_MS).toISOString();
  return `${local.slice(0, 19)}+08:00`;
}

export function computeRecentOrders({ orders, limit = 8, offset = 0 }) {
  const sorted = [...orders].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const page = sorted.slice(offset, offset + limit).map((o) => ({
    id: o.id,
    orderRef: o.order_ref,
    tableCode: o.table?.table_code ?? null,
    tableLabel: o.table?.label ?? null,
    orderStatus: o.order_status,
    paymentStatus: o.payment_status,
    paymentMethod: o.payment?.method ?? null,
    itemCount: o.units,
    total: o.sales,
    grossProfit: o.isPaidSale ? o.grossProfit : null,
    grossMarginPct: o.isPaidSale ? pct(o.grossProfit, o.sales) : null,
    handlingSeconds: o.payment?.handling_seconds ?? null,
    createdAt: toManilaIso(o.created_at),
    confirmedAt: toManilaIso(o.confirmed_at),
    completedAt: toManilaIso(o.completed_at),
  }));
  return { orders: page, pagination: { total: sorted.length, limit, offset } };
}

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

const ORDER_SELECT = [
  "id,order_ref,table_id,order_status,payment_status,total,created_at,confirmed_at,preparing_at,ready_at,completed_at,cancelled_at",
  "dining_tables(id,table_code,label)",
  "order_items(menu_item_id,item_name,quantity,unit_price,unit_cost,line_total)",
  "payments(method,amount,handling_seconds,confirmed_by,confirmed_at)",
].join(",");

function throwDbError(error) {
  console.error("[analytics] Supabase query failed:", error?.message || error);
  throw createAuthError(500, "ANALYTICS_QUERY_FAILED", "Failed to load analytics data.");
}

// The first page also returns the row count; the remaining pages are then
// fetched in parallel (a few at a time) instead of one after another.
export async function fetchOrders(db, from, to, { pageSize = PAGE_SIZE, concurrency = PAGE_CONCURRENCY } = {}) {
  const { startIso, endIso } = manilaRangeToUtc(from, to);
  const page = (start, withCount = false) =>
    db
      .from("orders")
      .select(ORDER_SELECT, withCount ? { count: "exact" } : undefined)
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + pageSize - 1);

  const first = await page(0, true);
  if (first.error) throwDbError(first.error);
  const pages = [first.data || []];
  if (pages[0].length < pageSize) return pages[0];

  // Without a count, fall back to reading page by page until a short page.
  if (typeof first.count !== "number") {
    for (let start = pageSize; ; start += pageSize) {
      const { data, error } = await page(start);
      if (error) throwDbError(error);
      pages.push(data || []);
      if (!data || data.length < pageSize) return pages.flat();
    }
  }

  const starts = [];
  for (let start = pageSize; start < first.count; start += pageSize) starts.push(start);
  for (let i = 0; i < starts.length; i += concurrency) {
    const results = await Promise.all(starts.slice(i, i + concurrency).map((start) => page(start)));
    for (const { data, error } of results) {
      if (error) throwDbError(error);
      pages.push(data || []);
    }
  }
  // Orders created after the count was taken land on a page past the count;
  // read on until a short page so none are dropped.
  for (let start = pageSize * pages.length; pages.at(-1).length === pageSize; start += pageSize) {
    const { data, error } = await page(start);
    if (error) throwDbError(error);
    pages.push(data || []);
  }
  return pages.flat();
}

async function fetchMenuItems(db) {
  const { data, error } = await db
    .from("menu_items")
    .select("id,name,category_id,price,cost_price,is_active,is_available,menu_categories(name)");
  if (error) throwDbError(error);
  return data || [];
}

async function fetchStaff(db) {
  const { data, error } = await db.from("staff_profiles").select("id,full_name");
  if (error) throwDbError(error);
  return data || [];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export function createAnalyticsService({ db = supabase, ttlMs = DATASET_TTL_MS } = {}) {
  // Short-lived cache so the dashboard's parallel endpoint calls share one
  // database read per range instead of each fetching the same orders.
  const cache = new Map();

  function cached(key, loader) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.promise;
    const promise = loader();
    cache.set(key, { promise, expiresAt: Date.now() + ttlMs });
    promise.catch(() => cache.delete(key));
    if (cache.size > 50) cache.delete(cache.keys().next().value);
    return promise;
  }

  const ordersFor = (from, to) => cached(`orders:${from}:${to}`, () => fetchOrders(db, from, to));
  const menuItemsList = () => cached("menu", () => fetchMenuItems(db));
  const staffList = () => cached("staff", () => fetchStaff(db));

  async function load(filter, { withPrevious = false } = {}) {
    const range = { from: filter.from, to: filter.to };
    const comparisonRange = withPrevious ? previousRange(filter.from, filter.to) : null;
    const [rawOrders, rawPrevious, menuItems] = await Promise.all([
      ordersFor(range.from, range.to),
      comparisonRange ? ordersFor(comparisonRange.from, comparisonRange.to) : null,
      menuItemsList(),
    ]);
    const opts = { categoryId: filter.categoryId, paymentMethod: filter.paymentMethod, menuItems };
    return {
      range,
      comparisonRange,
      menuItems,
      orders: prepareOrders(rawOrders, opts),
      previousOrders: rawPrevious ? prepareOrders(rawPrevious, opts) : null,
    };
  }

  return {
    async getSummary(query) {
      const filter = parseAnalyticsQuery(query);
      const data = await load(filter, { withPrevious: filter.compare });
      return computeSummary(data);
    },

    async getTrends(query) {
      const filter = parseAnalyticsQuery(query);
      const data = await load(filter, { withPrevious: filter.compare });
      return computeTrends({ ...data, granularity: filter.granularity });
    },

    async getMenuEngineering(query) {
      const filter = parseAnalyticsQuery(query);
      const data = await load(filter);
      return computeMenuEngineering({ ...data, ...filter });
    },

    async getPerformance(query) {
      const filter = parseAnalyticsQuery(query);
      const [data, staff] = await Promise.all([load(filter), staffList()]);
      return computePerformance({ orders: data.orders, staff });
    },

    async getRecentOrders(query) {
      const filter = parseAnalyticsQuery(query);
      const data = await load(filter);
      return computeRecentOrders({ orders: data.orders, limit: filter.limit ?? 8, offset: filter.offset });
    },

    /**
     * Compact verified-metrics snapshot for the AI advisor. Matches the shape
     * of the AI module's preview snapshot.
     */
    async getAnalyticsSnapshot(aiFilter = {}) {
      const filter = parseAnalyticsQuery({
        from: aiFilter.from,
        to: aiFilter.to,
        categoryId: aiFilter.categoryId,
        paymentMethod: aiFilter.paymentMethod,
      });
      const [data, staff] = await Promise.all([load(filter, { withPrevious: true }), staffList()]);
      const summary = computeSummary(data);
      const menu = computeMenuEngineering({ ...data, categoryId: filter.categoryId });
      const performance = computePerformance({ orders: data.orders, staff });
      const compactItem = ({ itemName, unitsSold, grossSales, grossProfit, grossMarginPct, quadrant }) => ({
        itemName, unitsSold, grossSales, grossProfit, grossMarginPct, quadrant,
      });
      return {
        range: summary.range,
        comparisonRange: summary.comparisonRange,
        kpis: summary.kpis,
        deltasPct: summary.deltasPct,
        paymentBreakdown: summary.paymentBreakdown,
        peakHours: computePeakHours(data.orders),
        menuEngineering: {
          quadrantCounts: menu.quadrantCounts,
          topItems: menu.items.filter((i) => i.unitsSold > 0).slice(0, 3).map(compactItem),
          lowPerformers: menu.items.filter((i) => i.quadrant === "dog" || i.quadrant === "puzzle").slice(-3).map(compactItem),
        },
        performance: {
          cashier: { avgHandlingSeconds: performance.cashier.avgHandlingSeconds, paymentsConfirmedCount: performance.cashier.paymentsConfirmedCount },
          kitchen: performance.kitchen,
          orderOutcomes: performance.orderOutcomes,
        },
      };
    },
  };
}

export const analyticsService = createAnalyticsService();
