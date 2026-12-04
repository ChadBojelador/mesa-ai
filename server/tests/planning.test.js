import assert from "node:assert/strict";
import test from "node:test";
import { validatePlanningInput } from "../src/modules/ai/planning.service.js";
import { validatePlanningEvent } from "../src/modules/advisor/planning-events.validators.js";

test("planning request accepts supported horizon and enforces Manila timezone", () => {
  assert.deepEqual(validatePlanningInput({ horizonDays: 30, tz: "Asia/Manila", sourceMode: "live", forceRefresh: true }), { horizonDays: 30, tz: "Asia/Manila", sourceMode: "live", forceRefresh: true });
  assert.throws(() => validatePlanningInput({ horizonDays: 7 }));
  assert.throws(() => validatePlanningInput({ horizonDays: 30, tz: "UTC" }));
});

test("planning events validate closure and date rules", () => {
  assert.deepEqual(validatePlanningEvent({ title: "Store closed", eventType: "closure", startsOn: "2026-12-25", endsOn: "2026-12-25", demandAdjustmentPct: -100 }), { title: "Store closed", eventType: "closure", startsOn: "2026-12-25", endsOn: "2026-12-25", demandAdjustmentPct: -100 });
  assert.throws(() => validatePlanningEvent({ title: "Bad closure", eventType: "closure", startsOn: "2026-12-25", endsOn: "2026-12-25", demandAdjustmentPct: -20 }));
  assert.throws(() => validatePlanningEvent({ title: "Reverse", eventType: "promotion", startsOn: "2026-12-26", endsOn: "2026-12-25", demandAdjustmentPct: 20 }));
});

test("restock urgency never asks to buy zero and ranks shortfalls", async () => {
  const { restockUrgency } = await import("../src/modules/ai/planning.service.js");
  // Empty, unused, no par: nothing to buy, so no alert (previously "critical: Buy 0").
  assert.equal(restockUrgency({ onHand: 0, leadUse: 0, buy: 0, dailyUse: 0, parLevel: 0 }), null);
  assert.equal(restockUrgency({ onHand: 100, leadUse: 150, buy: 50, dailyUse: 50, parLevel: 0 }), "critical");
  assert.equal(restockUrgency({ onHand: -20, leadUse: 0, buy: 20, dailyUse: 0, parLevel: 0 }), "critical");
  assert.equal(restockUrgency({ onHand: 200, leadUse: 100, buy: 50, dailyUse: 50, parLevel: 150 }), "high");
  assert.equal(restockUrgency({ onHand: 1000, leadUse: 100, buy: 0, dailyUse: 50, parLevel: 100 }), "monitor");
  assert.equal(restockUrgency({ onHand: 5000, leadUse: 100, buy: 0, dailyUse: 50, parLevel: 100 }), null);
});

test("planning alerts sort critical, then high, then monitor, keeping order within a level", async () => {
  const { sortAlerts } = await import("../src/modules/ai/planning.service.js");
  const input = [
    { severity: "monitor", recommendationKey: "m1" },
    { severity: "high", recommendationKey: "h1" },
    { severity: "critical", recommendationKey: "c1" },
    { severity: "monitor", recommendationKey: "m2" },
    { severity: "critical", recommendationKey: "c2" },
  ];
  assert.deepEqual(sortAlerts(input).map((alert) => alert.recommendationKey), ["c1", "c2", "h1", "m1", "m2"]);
  assert.equal(input[0].recommendationKey, "m1", "input is not mutated");
});

test("batched ingredient stock ignores sales from before the ingredient existed", async () => {
  const { buildIngredientStock } = await import("../src/modules/inventory/inventory.service.js");
  const ingredient = { id: "i1", on_hand_quantity: 1000, created_at: "2026-11-01T00:00:00.000Z" };
  const stock = buildIngredientStock(
    ingredient,
    [{ id: "a1", quantity_delta: -50, reason: "wastage", recorded_at: "2026-11-05T00:00:00.000Z" }],
    [
      { id: "s0", confirmedAt: "2026-10-30T00:00:00.000Z", quantity: 400 },
      { id: "s1", confirmedAt: "2026-11-03T00:00:00.000Z", quantity: 200 },
    ]
  );
  assert.equal(stock.calculatedOnHand, 750);
  assert.equal(stock.paidSalesLineCount, 1);
  assert.equal(stock.adjustmentCount, 1);
});

test("seed 005 gives every seed 001 menu item a recipe and only uses known ingredients", async () => {
  const { readFile } = await import("node:fs/promises");
  const seed = (name) => readFile(new URL(`../../supabase/seed/${name}`, import.meta.url), "utf8");
  const [menuSeed, fixture, setup] = await Promise.all([seed("001_dev_menu_and_tables.sql"), seed("002_dev_inventory_advisor_fixture.sql"), seed("005_dev_planning_setup.sql")]);
  const menuNames = [...menuSeed.matchAll(/\('(?:Meals|Sides|Drinks|Desserts)', '([^']+)'/g)].map((match) => match[1]);
  const recipeLine = /\('([^']+)',\s+'(b[12]000000-[0-9a-f-]+)'::uuid,\s+[\d.]+::numeric\)/g;
  const covered = new Set([...fixture.matchAll(recipeLine), ...setup.matchAll(recipeLine)].map((match) => match[1]));
  assert.ok(menuNames.length >= 13);
  assert.deepEqual(menuNames.filter((name) => !covered.has(name)), []);
  const defined = new Set([...fixture.matchAll(/\('(b1000000-[0-9a-f-]+)', '/g), ...setup.matchAll(/\('(b2000000-[0-9a-f-]+)', '/g)].map((match) => match[1]));
  const used = [...setup.matchAll(recipeLine)].map((match) => match[2]);
  assert.deepEqual(used.filter((id) => !defined.has(id)), []);
});
