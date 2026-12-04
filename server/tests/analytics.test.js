import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMenuEngineering,
  computePeakHours,
  computePerformance,
  computeRecentOrders,
  computeSummary,
  computeTrends,
  createAnalyticsService,
  fetchOrders,
  manilaParts,
  manilaRangeToUtc,
  parseAnalyticsQuery,
  prepareOrders,
  previousRange,
} from "../src/modules/analytics/analytics.service.js";

const CAT_MEALS = "11111111-1111-4111-8111-111111111111";
const CAT_DRINKS = "22222222-2222-4222-8222-222222222222";
const ADOBO = "aaaaaaaa-0000-4000-8000-000000000001";
const TEA = "aaaaaaaa-0000-4000-8000-000000000002";
const FLAN = "aaaaaaaa-0000-4000-8000-000000000003";
const CASHIER = "cccccccc-0000-4000-8000-000000000001";

const menuItems = [
  { id: ADOBO, name: "Chicken Adobo", category_id: CAT_MEALS, price: 150, cost_price: 55, is_active: true, is_available: true, menu_categories: { name: "Meals" } },
  { id: TEA, name: "Iced Tea", category_id: CAT_DRINKS, price: 60, cost_price: 8, is_active: true, is_available: true, menu_categories: { name: "Drinks" } },
  { id: FLAN, name: "Leche Flan", category_id: CAT_MEALS, price: 70, cost_price: 22, is_active: false, is_available: true, menu_categories: { name: "Meals" } },
];

const table = (n) => ({ id: `t${n}`, table_code: `T0${n}`, label: `Table ${n}` });
const item = (menuItemId, quantity, unitPrice, unitCost, name = "x") => ({
  menu_item_id: menuItemId, item_name: name, quantity, unit_price: unitPrice, unit_cost: unitCost, line_total: unitPrice * quantity,
});

// Times are UTC. 2026-11-25T04:10Z is 12:10 in Manila.
const currentOrders = [
  {
    id: "o1", order_ref: "ORD-1", table_id: "t1", order_status: "completed", payment_status: "paid", total: 360,
    created_at: "2026-11-25T04:10:00Z", confirmed_at: "2026-11-25T04:11:00Z", preparing_at: "2026-11-25T04:12:00Z",
    ready_at: "2026-11-25T04:20:00Z", completed_at: "2026-11-25T04:25:00Z",
    dining_tables: table(1),
    order_items: [item(ADOBO, 2, 150, 55, "Chicken Adobo"), item(TEA, 1, 60, 8, "Iced Tea")],
    payments: { method: "cash", amount: 360, handling_seconds: 40, confirmed_by: CASHIER },
  },
  {
    id: "o2", order_ref: "ORD-2", table_id: "t2", order_status: "preparing", payment_status: "paid", total: 150,
    created_at: "2026-11-25T04:40:00Z", confirmed_at: "2026-11-25T04:41:00Z", preparing_at: "2026-11-25T04:43:00Z",
    dining_tables: table(2),
    order_items: [item(ADOBO, 1, 150, 55, "Chicken Adobo")],
    payments: [{ method: "gcash", amount: 150, handling_seconds: 60, confirmed_by: CASHIER }],
  },
  {
    // 18:30 Manila on Nov 26
    id: "o3", order_ref: "ORD-3", table_id: "t1", order_status: "expired", payment_status: "unpaid", total: 60,
    created_at: "2026-11-26T10:30:00Z",
    dining_tables: table(1),
    order_items: [item(TEA, 1, 60, 8, "Iced Tea")],
    payments: null,
  },
];

const previousOrders = [
  {
    id: "p1", order_ref: "ORD-0", table_id: "t1", order_status: "completed", payment_status: "paid", total: 300,
    created_at: "2026-11-23T04:00:00Z", confirmed_at: "2026-11-23T04:01:00Z",
    dining_tables: table(1),
    order_items: [item(ADOBO, 2, 150, 55, "Chicken Adobo")],
    payments: { method: "cash", amount: 300, handling_seconds: 30, confirmed_by: CASHIER },
  },
];

const range = { from: "2026-11-25", to: "2026-11-26" };

test("Manila date helpers bucket by UTC+8 and build the previous period", () => {
  assert.deepEqual(manilaParts("2026-11-25T16:30:00Z"), { date: "2026-11-26", hour: 0 });
  assert.deepEqual(manilaRangeToUtc("2026-11-25", "2026-11-26"), {
    startIso: "2026-11-24T16:00:00.000Z",
    endIso: "2026-11-26T16:00:00.000Z",
  });
  assert.deepEqual(previousRange("2026-11-25", "2026-11-26"), { from: "2026-11-23", to: "2026-11-24" });
  assert.deepEqual(previousRange("2026-11-01", "2026-11-01"), { from: "2026-10-31", to: "2026-10-31" });
});

test("parseAnalyticsQuery validates dates, filters, and paging", () => {
  const parsed = parseAnalyticsQuery({ from: "2026-11-25", to: "2026-11-25", tz: "Asia/Manila", categoryId: "all", compare: "true" });
  assert.equal(parsed.granularity, "hour");
  assert.equal(parsed.categoryId, null);
  assert.equal(parsed.compare, true);
  assert.throws(() => parseAnalyticsQuery({ from: "2026-02-30", to: "2026-03-01" }), (e) => e.statusCode === 400);
  assert.throws(() => parseAnalyticsQuery({ from: "2026-11-26", to: "2026-11-25" }), (e) => e.code === "INVALID_DATE_RANGE");
  assert.throws(() => parseAnalyticsQuery({ from: "2026-11-25", to: "2026-11-25", categoryId: "nope" }), (e) => e.statusCode === 400);
  assert.throws(() => parseAnalyticsQuery({ from: "2026-11-25", to: "2026-11-25", paymentMethod: "card" }), (e) => e.statusCode === 400);
  assert.throws(() => parseAnalyticsQuery({ from: "2026-11-25", to: "2026-11-25", limit: "0" }), (e) => e.statusCode === 400);
  assert.throws(() => parseAnalyticsQuery({ from: "2026-11-25", to: "2026-11-25", tz: "UTC" }), (e) => e.statusCode === 400);
});

test("computeSummary counts only paid, non-cancelled orders and computes deltas", () => {
  const orders = prepareOrders(currentOrders, { menuItems });
  const prev = prepareOrders(previousOrders, { menuItems });
  const summary = computeSummary({ orders, previousOrders: prev, range, comparisonRange: previousRange(range.from, range.to) });

  // o1: sales 360, cogs 118; o2: sales 150, cogs 55. o3 is expired.
  assert.deepEqual(summary.kpis, {
    grossSales: 510,
    grossProfit: 337,
    grossMarginPct: 66.08,
    cogs: 173,
    paidOrdersCount: 2,
    averageOrderValue: 255,
    cancelledOrExpiredCount: 1,
  });
  assert.equal(summary.range.timezone, "Asia/Manila");
  assert.deepEqual(summary.comparisonRange, { from: "2026-11-23", to: "2026-11-24" });
  assert.equal(summary.deltasPct.grossSales, 70); // 510 vs 300
  assert.equal(summary.deltasPct.paidOrdersCount, 100);
  assert.equal(summary.deltasPct.grossMarginPct, round(66.08 - 63.33)); // percentage points
  assert.deepEqual(summary.paymentBreakdown, [
    { method: "cash", orderCount: 1, amount: 360, sharePct: 70.59 },
    { method: "gcash", orderCount: 1, amount: 150, sharePct: 29.41 },
  ]);
});

function round(v) {
  return Math.round(v * 100) / 100;
}

test("category and payment filters narrow the orders and their money", () => {
  const drinks = prepareOrders(currentOrders, { menuItems, categoryId: CAT_DRINKS });
  assert.deepEqual(drinks.map((o) => [o.id, o.sales]), [["o1", 60], ["o3", 60]]);
  const gcash = prepareOrders(currentOrders, { menuItems, paymentMethod: "gcash" });
  assert.deepEqual(gcash.map((o) => o.id), ["o2"]);
});

test("computeTrends fills empty day buckets and aligns the previous period", () => {
  const orders = prepareOrders(currentOrders, { menuItems });
  const prev = prepareOrders(previousOrders, { menuItems });
  const trends = computeTrends({ orders, previousOrders: prev, range, comparisonRange: previousRange(range.from, range.to), granularity: "day" });
  assert.equal(trends.granularity, "day");
  assert.deepEqual(trends.salesSeries.map((p) => [p.bucket, p.label, p.grossSales, p.orderCount, p.previousGrossSales]), [
    ["2026-11-25", "Nov 25", 510, 2, 300],
    ["2026-11-26", "Nov 26", 0, 0, 0],
  ]);

  const hourly = computeTrends({ orders, range: { from: "2026-11-25", to: "2026-11-25" }, granularity: "hour" });
  assert.equal(hourly.salesSeries[0].bucket, "2026-11-25T12:00");
  assert.equal(hourly.salesSeries[0].orderCount, 2);
  assert.equal("previousGrossSales" in hourly.salesSeries[0], false);
});

test("computePeakHours marks the busiest hours", () => {
  const peaks = computePeakHours(prepareOrders(currentOrders, { menuItems }));
  assert.deepEqual(peaks, [{ hour: 12, hourLabel: "12:00", orderCount: 2, grossSales: 510, grossProfit: 337, isPeak: true }]);
});

test("computeMenuEngineering classifies items into quadrants", () => {
  const orders = prepareOrders(currentOrders, { menuItems });
  const result = computeMenuEngineering({ orders, menuItems });
  // Archived Leche Flan did not sell, so it is excluded by default.
  assert.deepEqual(result.items.map((i) => [i.itemName, i.unitsSold, i.grossProfit, i.unitGrossProfit, i.quadrant]), [
    ["Chicken Adobo", 3, 285, 95, "star"],
    ["Iced Tea", 1, 52, 52, "dog"],
  ]);
  assert.deepEqual(result.quadrantCounts, { star: 1, plowhorse: 0, puzzle: 0, dog: 1 });
  assert.equal(result.benchmarks.totalUnitsSold, 4);
  assert.equal(result.benchmarks.avgPopularityUnits, 2);

  const withArchived = computeMenuEngineering({ orders, menuItems, includeArchived: true, limit: 2 });
  assert.equal(withArchived.items.length, 2);
  assert.equal(withArchived.quadrantCounts.puzzle + withArchived.quadrantCounts.dog, 2);
});

test("computePerformance reports cashier, kitchen, table, and outcome metrics", () => {
  const perf = computePerformance({ orders: prepareOrders(currentOrders, { menuItems }), staff: [{ id: CASHIER, full_name: "Cashier Staff" }] });
  assert.equal(perf.cashier.avgHandlingSeconds, 50);
  assert.equal(perf.cashier.medianHandlingSeconds, 50);
  assert.deepEqual(perf.cashier.byCashier, [
    { staffId: CASHIER, fullName: "Cashier Staff", confirmedCount: 2, totalAmount: 510, avgHandlingSeconds: 50, cashCount: 1, gcashCount: 1, onlineCount: 0 },
  ]);
  assert.deepEqual(perf.kitchen, {
    avgQueueWaitSeconds: 90, // 60s and 120s
    avgPrepSeconds: 480,
    avgFulfillmentSeconds: 840,
    completedOrdersCount: 1,
    activeInKitchenCount: 1,
  });
  assert.deepEqual(perf.tables.byTable.map((t) => [t.tableCode, t.orderCount, t.grossSales]), [["T01", 1, 360], ["T02", 1, 150]]);
  assert.deepEqual(perf.orderOutcomes, { completed: 1, cancelled: 0, expired: 1, inProgress: 1 });
});

test("computeRecentOrders sorts newest first and paginates", () => {
  const result = computeRecentOrders({ orders: prepareOrders(currentOrders, { menuItems }), limit: 2, offset: 0 });
  assert.deepEqual(result.pagination, { total: 3, limit: 2, offset: 0 });
  assert.equal(result.orders[0].orderRef, "ORD-3");
  assert.equal(result.orders[0].grossProfit, null);
  assert.equal(result.orders[0].createdAt, "2026-11-26T18:30:00+08:00");
  assert.equal(result.orders[1].paymentMethod, "gcash");
  assert.equal(result.orders[1].itemCount, 1);
});

/** Minimal stand-in for the supabase-js query builder used by the service. */
function fakeDb(tables, { withCounts = false, onRead } = {}) {
  const calls = [];
  return {
    calls,
    from(name) {
      const state = { name, filters: [], rangeArgs: null };
      const builder = {
        select(_cols, opts) { state.withCount = opts?.count === "exact"; return builder; },
        gte(col, val) { state.filters.push((r) => new Date(r[col]) >= new Date(val)); return builder; },
        lt(col, val) { state.filters.push((r) => new Date(r[col]) < new Date(val)); return builder; },
        order() { return builder; },
        range(a, b) { state.rangeArgs = [a, b]; return builder; },
        then(resolve, reject) {
          calls.push(state);
          let rows = (tables[name] || []).filter((r) => state.filters.every((f) => f(r)));
          const count = rows.length;
          if (state.rangeArgs) rows = rows.slice(state.rangeArgs[0], state.rangeArgs[1] + 1);
          const result = { data: rows, error: null, count: state.withCount && withCounts ? count : null };
          onRead?.(state);
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test("analytics service reads Supabase and builds the AI snapshot", async () => {
  const db = fakeDb({
    orders: [...previousOrders, ...currentOrders],
    menu_items: menuItems,
    staff_profiles: [{ id: CASHIER, full_name: "Cashier Staff" }],
  });
  const service = createAnalyticsService({ db, ttlMs: 60_000 });

  const summary = await service.getSummary({ from: "2026-11-25", to: "2026-11-26", compare: "true" });
  assert.equal(summary.kpis.grossSales, 510);
  assert.equal(summary.deltasPct.grossSales, 70);

  const ordersCallsBefore = db.calls.filter((c) => c.name === "orders").length;
  await service.getTrends({ from: "2026-11-25", to: "2026-11-26", compare: "true" });
  assert.equal(db.calls.filter((c) => c.name === "orders").length, ordersCallsBefore, "dataset is cached across endpoints");

  const snapshot = await service.getAnalyticsSnapshot({ from: "2026-11-25", to: "2026-11-26", categoryId: "all", paymentMethod: "all", sourceMode: "live" });
  assert.equal(snapshot.kpis.paidOrdersCount, 2);
  assert.equal(snapshot.menuEngineering.topItems[0].itemName, "Chicken Adobo");
  assert.equal(snapshot.performance.kitchen.avgPrepSeconds, 480);
  assert.equal(snapshot.performance.orderOutcomes.expired, 1);
  assert.equal(snapshot.peakHours[0].hourLabel, "12:00");

  await assert.rejects(() => service.getSummary({ from: "bad", to: "2026-11-26" }), (e) => e.statusCode === 400);
});

test("fetchOrders reads every page in parallel after counting, in created_at order", async () => {
  const day = "2026-11-25";
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: `o${String(i).padStart(2, "0")}`, created_at: `2026-11-25T0${Math.floor(i / 10)}:${String(i % 60).padStart(2, "0")}:00Z` }));
  const db = fakeDb({ orders: rows }, { withCounts: true });
  const result = await fetchOrders(db, day, day, { pageSize: 10, concurrency: 2 });
  assert.deepEqual(result.map((r) => r.id), rows.map((r) => r.id));
  assert.deepEqual(db.calls.map((c) => c.rangeArgs[0]), [0, 10, 20]);
  assert.equal(db.calls[0].withCount, true, "only the first page asks for the count");
  assert.equal(db.calls[1].withCount, false);
});

test("fetchOrders falls back to sequential pages without a count and keeps rows added after counting", async () => {
  const day = "2026-11-25";
  const make = (i) => ({ id: `o${String(i).padStart(2, "0")}`, created_at: `2026-11-25T01:${String(i).padStart(2, "0")}:00Z` });
  const noCount = fakeDb({ orders: Array.from({ length: 20 }, (_, i) => make(i)) });
  assert.equal((await fetchOrders(noCount, day, day, { pageSize: 10 })).length, 20);

  // 20 rows when counted, then 5 more arrive before the last pages are read.
  const table = Array.from({ length: 20 }, (_, i) => make(i));
  let added = false;
  const growing = fakeDb({ orders: table }, {
    withCounts: true,
    onRead: () => { if (!added) { added = true; table.push(...Array.from({ length: 5 }, (_, i) => make(20 + i))); } },
  });
  assert.equal((await fetchOrders(growing, day, day, { pageSize: 10, concurrency: 4 })).length, 25);
});
