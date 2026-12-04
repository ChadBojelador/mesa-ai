import { createAuthError } from "../../lib/errors.js";
import { analyticsService } from "../analytics/analytics.service.js";
import { llmRouter } from "./ai.providers.js";
import { toPlainText } from "./llm-text.js";

const DEFAULT_TTL_MS = 5 * 60 * 1000;
// A fallback caused by a passing provider problem is only cached briefly so
// the dashboard recovers soon after the provider does.
const DEFAULT_FALLBACK_TTL_MS = 30 * 1000;
// The analytics snapshot is shared by briefing, forecast, and every question
// for the same filter, so one database load serves a burst of requests.
const DEFAULT_SNAPSHOT_TTL_MS = 60 * 1000;
const MAX_CACHE_SIZE = 50;
const MAX_QUESTION_LENGTH = 500;
const MAX_HISTORY_MESSAGES = 8;
const MAX_HISTORY_ANSWER_LENGTH = 1500;
const MAX_ANSWER_LENGTH = 2000;
const NOT_CONFIGURED = "AI_NOT_CONFIGURED";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_PAYMENT_METHODS = new Set(["all", "cash", "gcash", "online"]);
const ALLOWED_SOURCE_MODES = new Set(["live", "preview"]);

const PREVIEW_SNAPSHOT_7D = {
  range: { from: "2026-11-19", to: "2026-11-25", timezone: "Asia/Manila" },
  comparisonRange: { from: "2026-11-12", to: "2026-11-18" },
  // The sample numbers cover 7 days whatever range the owner picks, so the
  // baseline forecast divides by this instead of the selected range length.
  sampleDays: 7,
  kpis: {
    grossSales: 84250.0,
    grossProfit: 52180.0,
    grossMarginPct: 61.93,
    cogs: 32070.0,
    paidOrdersCount: 248,
    averageOrderValue: 339.72,
    cancelledOrExpiredCount: 11,
  },
  deltasPct: {
    grossSales: 12.4,
    grossProfit: 14.1,
    grossMarginPct: 0.92,
    paidOrdersCount: 8.3,
    averageOrderValue: 3.8,
  },
  paymentBreakdown: [
    { method: "cash", orderCount: 146, amount: 47950.0, sharePct: 56.91 },
    { method: "gcash", orderCount: 102, amount: 36300.0, sharePct: 43.09 },
  ],
  peakHours: [
    { hour: 11, hourLabel: "11:00", orderCount: 32, grossSales: 10720.0, grossProfit: 6640.0, isPeak: true },
    { hour: 12, hourLabel: "12:00", orderCount: 42, grossSales: 14280.0, grossProfit: 8840.0, isPeak: true },
    { hour: 13, hourLabel: "13:00", orderCount: 36, grossSales: 12060.0, grossProfit: 7470.0, isPeak: true },
    { hour: 18, hourLabel: "18:00", orderCount: 28, grossSales: 9380.0, grossProfit: 5810.0, isPeak: true },
  ],
  menuEngineering: {
    quadrantCounts: { star: 4, plowhorse: 3, puzzle: 3, dog: 3 },
    topItems: [
      { itemName: "Chicken Adobo Rice Meal", unitsSold: 68, grossSales: 10200.0, grossProfit: 6460.0, grossMarginPct: 63.33, quadrant: "star" },
      { itemName: "Pork Sisig", unitsSold: 52, grossSales: 8840.0, grossProfit: 5460.0, grossMarginPct: 61.76, quadrant: "star" },
      { itemName: "Beef Tapa", unitsSold: 38, grossSales: 6840.0, grossProfit: 3800.0, grossMarginPct: 55.56, quadrant: "star" },
    ],
    // Both sell little but earn above the 61.93% average margin: puzzles.
    lowPerformers: [
      { itemName: "Iced Tea", unitsSold: 8, grossSales: 480.0, grossProfit: 416.0, grossMarginPct: 86.67, quadrant: "puzzle" },
      { itemName: "Leche Flan", unitsSold: 4, grossSales: 280.0, grossProfit: 192.0, grossMarginPct: 68.57, quadrant: "puzzle" },
    ],
  },
  performance: {
    cashier: { avgHandlingSeconds: 42, paymentsConfirmedCount: 248 },
    kitchen: { avgQueueWaitSeconds: 65, avgPrepSeconds: 480, avgFulfillmentSeconds: 720, completedOrdersCount: 237 },
    orderOutcomes: { completed: 237, cancelled: 5, expired: 6, inProgress: 11 },
  },
};

const QUADRANT_ADVICE = {
  star: "popular and high margin; keep it prominent",
  plowhorse: "popular but lower margin; review its recipe cost or price",
  puzzle: "high margin but rarely ordered; try better menu placement or a bundle",
  dog: "rarely ordered and lower margin; consider reworking or removing it",
};

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function formatPhp(value) {
  return `PHP ${Number(value || 0).toLocaleString("en-PH", { maximumFractionDigits: 2 })}`;
}

function formatSigned(value) {
  return `${value >= 0 ? "+" : ""}${value}`;
}

function formatDuration(seconds) {
  const s = Math.round(Number(seconds || 0));
  return s >= 120 ? `${round2(s / 60).toFixed(1).replace(/\.0$/, "")} min` : `${s}s`;
}

function defaultDateRange() {
  const now = new Date();
  const manilaOffsetMs = 8 * 60 * 60 * 1000;
  const manilaNow = new Date(now.getTime() + manilaOffsetMs);
  const to = manilaNow.toISOString().slice(0, 10);
  const fromDate = new Date(manilaNow.getTime() - 6 * 24 * 60 * 60 * 1000);
  const from = fromDate.toISOString().slice(0, 10);
  return { from, to };
}

function normalizeFilterParams(input = {}) {
  const defaults = defaultDateRange();
  const from = typeof input.from === "string" && DATE_RE.test(input.from) ? input.from : defaults.from;
  const to = typeof input.to === "string" && DATE_RE.test(input.to) ? input.to : defaults.to;
  if (from > to) {
    throw createAuthError(400, "INVALID_DATE_RANGE", "`from` date must be on or before `to` date.");
  }

  const tz = typeof input.tz === "string" && input.tz.trim() ? input.tz.trim() : "Asia/Manila";
  const categoryId = typeof input.categoryId === "string" && input.categoryId.trim() ? input.categoryId.trim() : "all";
  const paymentMethod =
    typeof input.paymentMethod === "string" && ALLOWED_PAYMENT_METHODS.has(input.paymentMethod)
      ? input.paymentMethod
      : "all";
  const sourceMode =
    typeof input.sourceMode === "string" && ALLOWED_SOURCE_MODES.has(input.sourceMode)
      ? input.sourceMode
      : "live";

  return {
    from,
    to,
    tz,
    compare: Boolean(input.compare),
    categoryId,
    paymentMethod,
    sourceMode,
    forceRefresh: Boolean(input.forceRefresh),
  };
}

/**
 * Compute deterministic anomaly flags from verified backend metrics so the LLM
 * only explains thresholds rather than doing arithmetic.
 */
export function computeAnomalyFlags(snapshot) {
  const kpis = snapshot?.kpis || {};
  const deltas = snapshot?.deltasPct || {};
  const perf = snapshot?.performance || {};
  const totalAttempts = Number(kpis.paidOrdersCount || 0) + Number(kpis.cancelledOrExpiredCount || 0);
  const cancellationRatePct = totalAttempts > 0 ? round2((Number(kpis.cancelledOrExpiredCount || 0) / totalAttempts) * 100) : 0;

  const flags = [];
  if (typeof deltas.grossMarginPct === "number" && deltas.grossMarginPct <= -3) {
    flags.push({
      type: "margin_drop",
      severity: "warning",
      metric: "grossMarginPctDelta",
      value: deltas.grossMarginPct,
      // grossMarginPct deltas are percentage points, not percent changes.
      detail: `Gross margin fell ${Math.abs(deltas.grossMarginPct)} percentage points vs prior period.`,
    });
  }
  if (typeof deltas.grossSales === "number" && deltas.grossSales <= -10) {
    flags.push({
      type: "sales_drop",
      severity: "warning",
      metric: "grossSalesDelta",
      value: deltas.grossSales,
      detail: `Gross sales declined by ${Math.abs(deltas.grossSales)}% vs prior period.`,
    });
  }
  if (cancellationRatePct >= 10) {
    flags.push({
      type: "cancellation_spike",
      severity: "warning",
      metric: "cancellationRatePct",
      value: cancellationRatePct,
      detail: `Cancelled/expired orders represent ${cancellationRatePct}% of order volume.`,
    });
  }
  if (Number(perf?.kitchen?.avgPrepSeconds || 0) >= 600) {
    flags.push({
      type: "slow_kitchen_prep",
      severity: "warning",
      metric: "avgPrepSeconds",
      value: perf.kitchen.avgPrepSeconds,
      detail: `Average kitchen prep time is ${Math.round(perf.kitchen.avgPrepSeconds / 60)} minutes.`,
    });
  }
  if (Number(perf?.cashier?.avgHandlingSeconds || 0) >= 90) {
    flags.push({
      type: "slow_cashier_handling",
      severity: "info",
      metric: "avgHandlingSeconds",
      value: perf.cashier.avgHandlingSeconds,
      detail: `Average cashier handling time is ${perf.cashier.avgHandlingSeconds}s.`,
    });
  }

  return { cancellationRatePct, flags };
}

/**
 * Compute deterministic baseline forecast numbers from historical snapshot.
 */
export function computeBaselineForecast(snapshot, horizonDays = 7) {
  const clampedDays = Math.min(30, Math.max(1, Number.parseInt(horizonDays, 10) || 7));
  const kpis = snapshot?.kpis || {};
  const fromDate = new Date(`${snapshot?.range?.from || "2026-11-19"}T00:00:00Z`);
  const toDate = new Date(`${snapshot?.range?.to || "2026-11-25"}T00:00:00Z`);
  const rangeDays = Math.max(1, Math.round((toDate - fromDate) / (24 * 60 * 60 * 1000)) + 1);
  const observedDays = Number(snapshot?.sampleDays) > 0 ? Number(snapshot.sampleDays) : rangeDays;

  const dailyOrders = Number(kpis.paidOrdersCount || 0) / observedDays;
  const dailySales = Number(kpis.grossSales || 0) / observedDays;
  const dailyProfit = Number(kpis.grossProfit || 0) / observedDays;

  return {
    horizonDays: clampedDays,
    observedDays,
    expectedOrders: Math.round(dailyOrders * clampedDays),
    expectedGrossSales: round2(dailySales * clampedDays),
    expectedGrossProfit: round2(dailyProfit * clampedDays),
    expectedGrossMarginPct: round2(kpis.grossMarginPct || 0),
    peakHours: (snapshot?.peakHours || []).filter((h) => h.isPeak).map((h) => h.hourLabel),
  };
}

/**
 * Keep only well-formed recent turns. History comes from the browser, so it is
 * bounded, trimmed, and made to start with an owner turn.
 */
export function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const turns = history
    .filter(
      (item) =>
        item &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim().length > 0
    )
    .slice(-MAX_HISTORY_MESSAGES);
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns.map((item) => ({
    role: item.role,
    content: item.content
      .trim()
      .slice(0, item.role === "user" ? MAX_QUESTION_LENGTH : MAX_HISTORY_ANSWER_LENGTH),
  }));
}

/** Busiest hours first, at most six, so the prompt stays small. */
function busiestHours(peakHours) {
  return [...(peakHours || [])]
    .sort((a, b) => Number(b.orderCount || 0) - Number(a.orderCount || 0))
    .slice(0, 6)
    .map(({ hourLabel, orderCount, grossSales, isPeak }) => ({ hourLabel, orderCount, grossSales, isPeak: Boolean(isPeak) }));
}

function compactPerformance(performance) {
  const cashier = performance?.cashier || {};
  const kitchen = performance?.kitchen || {};
  return {
    cashier: {
      avgHandlingSeconds: cashier.avgHandlingSeconds ?? null,
      paymentsConfirmedCount: cashier.paymentsConfirmedCount ?? null,
    },
    kitchen: {
      avgQueueWaitSeconds: kitchen.avgQueueWaitSeconds ?? null,
      avgPrepSeconds: kitchen.avgPrepSeconds ?? null,
      avgFulfillmentSeconds: kitchen.avgFulfillmentSeconds ?? null,
      completedOrdersCount: kitchen.completedOrdersCount ?? null,
    },
    orderOutcomes: performance?.orderOutcomes ?? null,
  };
}

function marginDeltaClause(deltasPct, comparisonRange) {
  const delta = deltasPct?.grossMarginPct;
  if (typeof delta !== "number") return " (no prior-period comparison available)";
  const versus = comparisonRange?.from ? `${comparisonRange.from} to ${comparisonRange.to}` : "the prior period";
  return ` (${formatSigned(delta)} percentage points vs ${versus})`;
}

function buildFallbackBriefing(facts) {
  const { kpis, deltasPct, anomalies } = facts;
  const salesTrend =
    typeof deltasPct?.grossSales === "number"
      ? ` (${formatSigned(deltasPct.grossSales)}% vs prior period)`
      : "";
  const alerts =
    anomalies.flags.length > 0
      ? anomalies.flags.map((f) => f.detail)
      : ["No critical operational anomalies detected in the selected range."];

  return {
    summary: `Recorded ${kpis.paidOrdersCount} paid orders generating ${formatPhp(kpis.grossSales)} in gross sales${salesTrend}, with ${formatPhp(kpis.grossProfit)} gross profit (${kpis.grossMarginPct}% gross margin).`,
    alerts,
    watchItems: [
      `Cancellation/expiry rate stands at ${anomalies.cancellationRatePct}% (${kpis.cancelledOrExpiredCount} orders).`,
      `Average kitchen prep time is ${Math.round((facts.performance?.kitchen?.avgPrepSeconds || 0) / 60)} min.`,
    ],
  };
}

function buildFallbackForecast(facts) {
  const { forecast, menuEngineering } = facts;
  const topStar = menuEngineering?.topItems?.[0]?.itemName || "top-selling items";
  const low = menuEngineering?.lowPerformers?.[0];
  const peakList = forecast.peakHours.length > 0 ? forecast.peakHours.join(", ") : "11:00–13:00";

  const recommendations = [`Feature ${topStar} as a primary combo anchor to protect gross profit volume.`];
  if (low) {
    recommendations.push(`Review ${low.itemName} (${QUADRANT_ADVICE[low.quadrant] || "low popularity"}).`);
  }

  return {
    outlookSummary: `Over the next ${forecast.horizonDays} days, baseline trends project ~${forecast.expectedOrders} paid orders, ${formatPhp(forecast.expectedGrossSales)} gross sales, and ${formatPhp(forecast.expectedGrossProfit)} gross profit at ${forecast.expectedGrossMarginPct}% gross margin.`,
    peakHourAdvice: `Peak demand is concentrated around ${peakList}; ensure prep stations and cashier coverage are staffed ahead of those windows.`,
    recommendations,
  };
}

// Keyword intents for the no-AI fallback. English plus common Filipino words.
const QNA_INTENTS = [
  ["net", /\bnet\b|\bneto\b/],
  ["margin", /margin|profit|\btubo\b|\bkita\b|kinita|kumita|\bearn/],
  ["menu", /menu|\bitems?\b|dish|promot|best.?sell|\btop\b|popular|\bsell|ulam|pagkain|bundle|combo|ibenta/],
  ["peak", /peak|\bhours?\b|busy|busiest|rush|\boras\b|matao|dagsa|staffing/],
  ["kitchen", /kitchen|\bprep|cook|\bslow|waiting|\bwait\b|fulfil|serve|kusina|luto|tagal/],
  ["cashier", /cashier|kahera|counter/],
  ["payment", /payment|gcash|\bcash\b|\bpay\b|\bpaid by\b|bayad/],
  ["cancel", /cancel|expir|unpaid|abandon/],
  ["sales", /sales|revenue|benta|\borders?\b|kumusta|how are we|how did we|average order/],
];

const SMALL_TALK_RE =
  /^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|day)|magandang\s+(?:umaga|hapon|gabi|araw)|kumusta|musta|thanks|thank\s+you|salamat|ok(?:ay)?|what\s+can\s+you\s+do|who\s+are\s+you|help)(?:\s+(?:po|mesa(?:\s+ai)?|there))*[\s!.,?]*$/i;

/** A greeting, thanks, or "what can you do", with no actual metrics question. */
export function isSmallTalk(question) {
  return SMALL_TALK_RE.test(String(question || "").trim());
}

const SMALL_TALK_REPLY =
  "Hello! I'm MESA AI. Ask me about this period's sales, gross profit and gross margin, best and weakest menu items, peak hours, kitchen and cashier times, payment mix, or cancellations.";

export function detectQnaIntents(question) {
  const q = String(question || "").toLowerCase();
  return QNA_INTENTS.filter(([, re]) => re.test(q)).map(([key]) => key);
}

/**
 * Deterministic answer when no AI provider is reachable. It covers every
 * topic the starter prompts and placeholder suggest, and joins answers when a
 * question asks about several topics at once.
 */
export function buildFallbackQna(question, facts) {
  const { kpis = {}, deltasPct, anomalies = {}, menuEngineering, performance, paymentBreakdown, peakHours, comparisonRange } = facts;
  if (isSmallTalk(question)) return SMALL_TALK_REPLY;
  const intents = new Set(detectQnaIntents(question));
  const lines = [];
  const period = `${facts.range?.from} to ${facts.range?.to}`;

  if (intents.has("net")) {
    lines.push("MESA tracks gross profit (sales minus ingredient cost), not net profit, because rent, wages, and other operating costs are not recorded in the system.");
  }
  if (intents.has("sales") || intents.size === 0) {
    const salesDelta = typeof deltasPct?.grossSales === "number" ? ` (${formatSigned(deltasPct.grossSales)}% vs prior period)` : "";
    lines.push(`From ${period}: ${kpis.paidOrdersCount ?? 0} paid orders and ${formatPhp(kpis.grossSales)} in gross sales${salesDelta}, averaging ${formatPhp(kpis.averageOrderValue)} per order.`);
  }
  if (intents.has("margin") || intents.has("net") || intents.size === 0) {
    lines.push(`Gross profit is ${formatPhp(kpis.grossProfit)} at a ${kpis.grossMarginPct ?? 0}% gross margin${marginDeltaClause(deltasPct, comparisonRange)}.`);
  }
  if (intents.has("menu")) {
    const top = (menuEngineering?.topItems || []).slice(0, 3);
    const low = (menuEngineering?.lowPerformers || []).slice(0, 2);
    if (top.length) {
      lines.push(`Best performers: ${top.map((i) => `${i.itemName} (${i.unitsSold} sold, ${formatPhp(i.grossProfit)} gross profit)`).join("; ")}. Promote these first.`);
    }
    if (low.length) {
      lines.push(`Needs attention: ${low.map((i) => `${i.itemName}, ${QUADRANT_ADVICE[i.quadrant] || "low popularity"}`).join("; ")}.`);
    }
    if (!top.length && !low.length) lines.push("No menu item sales were recorded for this period.");
  }
  if (intents.has("peak")) {
    const hours = busiestHours(peakHours).slice(0, 3);
    lines.push(
      hours.length
        ? `Busiest hours: ${hours.map((h) => `${h.hourLabel} (${h.orderCount} orders)`).join(", ")}. Staff the kitchen and cashier ahead of these windows.`
        : "No paid orders were recorded, so there are no peak hours for this period."
    );
  }
  if (intents.has("kitchen")) {
    const k = performance?.kitchen || {};
    lines.push(
      k.completedOrdersCount
        ? `The kitchen averaged ${formatDuration(k.avgPrepSeconds)} of prep after a ${formatDuration(k.avgQueueWaitSeconds)} queue wait, ${formatDuration(k.avgFulfillmentSeconds)} from payment to completion, across ${k.completedOrdersCount} completed orders.`
        : "No completed kitchen orders were recorded for this period."
    );
  }
  if (intents.has("cashier")) {
    const c = performance?.cashier || {};
    lines.push(`Cashiers confirmed ${c.paymentsConfirmedCount ?? 0} payments, averaging ${formatDuration(c.avgHandlingSeconds)} each.`);
  }
  if (intents.has("payment")) {
    const mix = paymentBreakdown || [];
    lines.push(
      mix.length
        ? `Payment mix: ${mix.map((p) => `${p.method} ${p.sharePct}% (${p.orderCount} orders, ${formatPhp(p.amount)})`).join(", ")}.`
        : "No paid orders were recorded for this period."
    );
  }
  if (intents.has("cancel")) {
    lines.push(`There were ${kpis.cancelledOrExpiredCount ?? 0} cancelled or expired orders (${anomalies.cancellationRatePct ?? 0}% of order volume).`);
  }

  return lines.join("\n");
}

const SYSTEM_RULES = [
  "You are MESA AI, an executive restaurant analytics advisor.",
  "Use ONLY the verified JSON metrics provided. Never invent, extrapolate, or alter any numbers.",
  "Always use 'gross profit' and 'gross margin' terminology. Never say 'net profit' or 'net margin'.",
  "Do not suggest or claim to execute automatic database or menu edits.",
].join(" ");

const METRIC_NOTES = [
  "Currency is Philippine pesos; write amounts as PHP 1,234.",
  "deltasPct values are percent changes versus comparisonRange, except deltasPct.grossMarginPct, which is a change in percentage points; describe it as percentage points.",
  "A null delta means there is no comparison data.",
  "Durations are in seconds; convert anything of 120 seconds or more to minutes.",
  "Menu quadrants: star = popular and high margin, plowhorse = popular but low margin, puzzle = high margin but rarely ordered, dog = rarely ordered and low margin.",
].join(" ");

const QNA_RULES = [
  "Answer the owner's question in plain text without Markdown, bullet symbols, or tables, in at most 120 words.",
  "If the owner only greets you, thanks you, or asks what you can do, reply in one or two short sentences listing the topics you can answer, and do not quote any metrics.",
  "Answer only what was asked; do not add a full metrics summary unless asked for one.",
  "Reply in the language the owner uses (English, Filipino, or Taglish).",
  "If the metrics cannot answer the question, say in one sentence which data is missing, then give the closest related metric.",
  "Do not state causes the data does not show; you may point out which metrics moved together.",
  "If a request is unrelated to the restaurant's performance, say in one short sentence that you can only help with the restaurant's metrics.",
].join(" ");

// Server-side guard: prompts ask for gross terminology, this enforces it.
const BANNED_ANSWER_PHRASES = /\bnet\s+(profit|margin|income|earnings)\b/i;

export function validateQnaAnswer(text) {
  const plain = toPlainText(text);
  if (!plain || plain.length > MAX_ANSWER_LENGTH) return null;
  if (BANNED_ANSWER_PHRASES.test(plain)) return null;
  return plain;
}

function containsBannedPhrase(...texts) {
  return texts.flat().some((t) => typeof t === "string" && BANNED_ANSWER_PHRASES.test(t));
}

const PLANNING_BANNED_PHRASES = /\b(net\s+(profit|margin)|ordered|order has been placed|adjusted stock|stock was adjusted|consumed stock|automatic(?:ally)?\s+order)\b/i;
const NUMBER_RE = /\d/;

export function buildFallbackPlanningInterpretation(facts) {
  const forecast = facts.forecast || {};
  const topAlerts = (facts.alerts || []).slice(0, 5);
  const summary = topAlerts.length
    ? `Forecast: PHP ${Number(forecast.expectedGrossProfit || 0).toLocaleString("en-PH")} gross profit at ${Number(forecast.expectedGrossMarginPct || 0).toFixed(1)}% gross margin. Review the highest-priority verified stock and setup actions below.`
    : `Forecast: PHP ${Number(forecast.expectedGrossProfit || 0).toLocaleString("en-PH")} gross profit at ${Number(forecast.expectedGrossMarginPct || 0).toFixed(1)}% gross margin. No critical stock action is currently calculated.`;
  return { summary, prioritizedActions: topAlerts.map((alert) => ({ recommendationKey: alert.recommendationKey, text: alert.message, severity: alert.severity })) };
}

/** Gemini may choose and explain verified actions, but never supplies the facts or action quantities. */
export function validatePlanningInterpretation(parsed, facts) {
  if (typeof parsed?.summary !== "string" || !parsed.summary.trim() || parsed.summary.length > 600) return null;
  const summary = parsed.summary.trim();
  // Keep free-form prose qualitative; quantities and operational actions come
  // from the deterministic facts so Gemini cannot fabricate them.
  if (PLANNING_BANNED_PHRASES.test(summary) || NUMBER_RE.test(summary)) return null;
  const available = new Map((facts.alerts || []).map((alert) => [alert.recommendationKey, alert]));
  const requestedKeys = Array.isArray(parsed.prioritizedRecommendationKeys) ? parsed.prioritizedRecommendationKeys : [];
  if (requestedKeys.length > 5 || requestedKeys.some((key) => typeof key !== "string" || !available.has(key))) return null;
  const uniqueKeys = [...new Set(requestedKeys)];
  return { summary, prioritizedActions: uniqueKeys.map((key) => { const action = available.get(key); return { recommendationKey: key, text: action.message, severity: action.severity }; }) };
}

/** Bounded TTL cache with in-flight de-duplication. */
function createTtlCache(maxSize) {
  const entries = new Map();
  const inFlight = new Map();

  function get(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      entries.delete(key);
      return null;
    }
    return entry.value;
  }

  function set(key, value, ttlMs) {
    if (!(ttlMs > 0)) return;
    entries.delete(key);
    if (entries.size >= maxSize) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey !== undefined) entries.delete(oldestKey);
    }
    entries.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  /**
   * Return a cached value, join an identical request already running, or run
   * the producer. `ttlFor(result)` decides how long the result is kept.
   */
  async function getOrCreate(key, { forceRefresh = false, ttlFor, onHit }, producer) {
    if (!forceRefresh) {
      const hit = get(key);
      if (hit) return onHit ? onHit(hit) : hit;
      const pending = inFlight.get(key);
      if (pending) return pending;
    }
    const promise = producer()
      .then((result) => {
        set(key, result, ttlFor(result));
        return result;
      })
      .finally(() => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
    inFlight.set(key, promise);
    return promise;
  }

  return { getOrCreate, get size() { return entries.size; } };
}

export function createAiService({
  llm: llmOption,
  // Older name for the LLM dependency, kept so existing callers keep working.
  gemini,
  analytics = null,
  ttlMs = DEFAULT_TTL_MS,
  fallbackTtlMs = DEFAULT_FALLBACK_TTL_MS,
  snapshotTtlMs = DEFAULT_SNAPSHOT_TTL_MS,
  maxCacheSize = MAX_CACHE_SIZE,
} = {}) {
  const llm = llmOption ?? gemini ?? llmRouter;
  const responseCache = createTtlCache(maxCacheSize);
  const snapshotCache = createTtlCache(maxCacheSize);

  /** Call the LLM and report which provider and model answered. */
  async function callLlm(kind, options) {
    if (typeof llm.complete === "function") {
      const result = await llm.complete({ kind, ...options });
      return {
        value: result.value,
        source: result.providerKind === "backup" ? "backup" : "gemini",
        provider: result.provider ?? null,
        model: result.model ?? llm.model ?? null,
      };
    }
    const value = kind === "json" ? await llm.generateJson(options) : await llm.generateText(options);
    return { value, source: "gemini", provider: null, model: llm.model ?? null };
  }

  function responseTtl(result) {
    const reason = result?.meta?.fallbackReason;
    // A fallback because no provider is configured will not change; cache it fully.
    return result?.meta?.source === "fallback" && reason !== NOT_CONFIGURED ? fallbackTtlMs : ttlMs;
  }

  function withResponseCache(key, forceRefresh, producer, ttlFor = responseTtl) {
    return responseCache.getOrCreate(
      key,
      { forceRefresh, ttlFor, onHit: (hit) => ({ ...hit, meta: { ...hit.meta, cached: true } }) },
      producer
    );
  }

  async function loadSnapshot(filter) {
    if (filter.sourceMode === "preview") {
      return {
        ...PREVIEW_SNAPSHOT_7D,
        range: { from: filter.from, to: filter.to, timezone: filter.tz },
      };
    }

    if (analytics && typeof analytics.getAnalyticsSnapshot === "function") {
      return analytics.getAnalyticsSnapshot(filter);
    }

    throw createAuthError(
      501,
      "ANALYTICS_NOT_READY",
      "Live analytics endpoints are not yet implemented. Switch to Preview mode to use AI Advisor."
    );
  }

  function getVerifiedMetricsSnapshot(filter) {
    const { forceRefresh, ...keyFilter } = filter;
    return snapshotCache.getOrCreate(
      JSON.stringify(keyFilter),
      { forceRefresh, ttlFor: () => snapshotTtlMs },
      () => loadSnapshot(filter)
    );
  }

  function aiMeta({ source, fallbackReason, provider, model }, filter, extra = {}) {
    return {
      source,
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(provider ? { provider } : {}),
      model: model ?? llm.model ?? null,
      generatedAt: new Date().toISOString(),
      sourceMode: filter.sourceMode,
      ...extra,
    };
  }

  return {
    async interpretPlanning(facts) {
      let used = { source: "fallback", provider: null, model: llm.model ?? null };
      let fallbackReason = llm.isConfigured ? null : NOT_CONFIGURED;
      let interpretation = null;
      const compactFacts = {
        forecast: facts.forecast,
        alerts: (facts.alerts || []).slice(0, 10).map(({ recommendationKey, severity, message }) => ({ recommendationKey, severity, message })),
        setupWarnings: (facts.setupWarnings || []).slice(0, 10).map(({ type, message }) => ({ type, message })),
      };
      if (llm.isConfigured) {
        try {
          const result = await callLlm("json", {
            systemInstruction: `${SYSTEM_RULES} For planning, distinguish forecasts from suggested actions. Never claim stock was ordered, adjusted, or consumed. Do not mention net profit. Return JSON only: {"summary":"qualitative executive summary without numbers","prioritizedRecommendationKeys":["verified key"]}. Return no more than five keys and only keys supplied in verified facts.`,
            contents: `Explain these verified planning facts. Do not introduce quantities, names, actions, or claims not present in the JSON.\n${JSON.stringify(compactFacts)}`,
          });
          interpretation = validatePlanningInterpretation(result.value, facts);
          if (interpretation) { used = result; fallbackReason = null; }
          else fallbackReason = "GEMINI_UNSAFE_OR_INVALID_PLANNING_OUTPUT";
        } catch (error) {
          fallbackReason = error?.code || "AI_ERROR";
          console.warn("[ai] Planning interpretation fallback:", fallbackReason, error?.message);
        }
      }
      if (!interpretation) interpretation = buildFallbackPlanningInterpretation(facts);
      return {
        interpretation,
        meta: {
          source: used.source,
          ...(fallbackReason ? { fallbackReason } : {}),
          ...(used.provider ? { provider: used.provider } : {}),
          model: used.model,
        },
      };
    },

    getStatus() {
      const routerStatus = typeof llm.getStatus === "function" ? llm.getStatus() : {};
      return {
        configured: Boolean(llm.isConfigured),
        model: llm.model ?? null,
        mode: llm.isConfigured ? "ai" : "fallback",
        cacheEntries: responseCache.size,
        ...routerStatus,
      };
    },

    async getBriefing(rawInput = {}) {
      const filter = normalizeFilterParams(rawInput);
      const { forceRefresh, ...cacheFilter } = filter;
      const cacheKey = JSON.stringify({ endpoint: "briefing", ...cacheFilter });

      return withResponseCache(cacheKey, forceRefresh, async () => {
        const snapshot = await getVerifiedMetricsSnapshot(filter);
        const anomalies = computeAnomalyFlags(snapshot);
        const facts = {
          range: snapshot.range,
          comparisonRange: snapshot.comparisonRange,
          kpis: snapshot.kpis,
          deltasPct: snapshot.deltasPct,
          anomalies,
          performance: snapshot.performance,
        };

        let interpretation;
        let used = { source: "fallback", provider: null, model: null };
        let fallbackReason = llm.isConfigured ? null : NOT_CONFIGURED;
        if (llm.isConfigured) {
          try {
            const result = await callLlm("json", {
              systemInstruction: `${SYSTEM_RULES} ${METRIC_NOTES} Return JSON with keys: summary (string), alerts (string[]), watchItems (string[]).`,
              contents: `Analyze these verified restaurant metrics and explain any anomalies:\n${JSON.stringify(facts)}`,
            });
            const parsed = result.value;
            if (typeof parsed?.summary !== "string") {
              fallbackReason = "AI_INVALID_SHAPE";
            } else {
              const candidate = {
                summary: toPlainText(parsed.summary),
                alerts: Array.isArray(parsed.alerts) ? parsed.alerts.filter((a) => typeof a === "string").map(toPlainText) : [],
                watchItems: Array.isArray(parsed.watchItems) ? parsed.watchItems.filter((a) => typeof a === "string").map(toPlainText) : [],
              };
              if (containsBannedPhrase(candidate.summary, candidate.alerts, candidate.watchItems)) {
                fallbackReason = "AI_UNSAFE_OUTPUT";
              } else {
                interpretation = candidate;
                used = result;
                fallbackReason = null;
              }
            }
          } catch (err) {
            fallbackReason = err?.code || "AI_ERROR";
            console.warn("[ai] Briefing fallback:", fallbackReason, err?.message);
          }
        }

        if (!interpretation) {
          interpretation = buildFallbackBriefing(facts);
        }

        return {
          facts,
          interpretation,
          meta: aiMeta({ ...used, fallbackReason }, filter, { cached: false }),
        };
      });
    },

    async getForecast(rawInput = {}) {
      const filter = normalizeFilterParams(rawInput);
      const { forceRefresh, ...cacheFilter } = filter;
      const horizonDays = Math.min(30, Math.max(1, Number.parseInt(rawInput.horizonDays, 10) || 7));
      const cacheKey = JSON.stringify({ endpoint: "forecast", ...cacheFilter, horizonDays });

      return withResponseCache(cacheKey, forceRefresh, async () => {
        const snapshot = await getVerifiedMetricsSnapshot(filter);
        const forecast = computeBaselineForecast(snapshot, horizonDays);
        const facts = {
          range: snapshot.range,
          forecast,
          menuEngineering: snapshot.menuEngineering,
        };

        let interpretation;
        let used = { source: "fallback", provider: null, model: null };
        let fallbackReason = llm.isConfigured ? null : NOT_CONFIGURED;
        if (llm.isConfigured) {
          try {
            const result = await callLlm("json", {
              systemInstruction: `${SYSTEM_RULES} ${METRIC_NOTES} Return JSON with keys: outlookSummary (string), peakHourAdvice (string), recommendations (string[]).`,
              contents: `Explain this baseline forecast and suggest read-only menu/promo recommendations:\n${JSON.stringify(facts)}`,
            });
            const parsed = result.value;
            if (typeof parsed?.outlookSummary !== "string") {
              fallbackReason = "AI_INVALID_SHAPE";
            } else {
              const candidate = {
                outlookSummary: toPlainText(parsed.outlookSummary),
                peakHourAdvice: typeof parsed.peakHourAdvice === "string" ? toPlainText(parsed.peakHourAdvice) : "",
                recommendations: Array.isArray(parsed.recommendations)
                  ? parsed.recommendations.filter((r) => typeof r === "string").map(toPlainText)
                  : [],
              };
              if (containsBannedPhrase(candidate.outlookSummary, candidate.peakHourAdvice, candidate.recommendations)) {
                fallbackReason = "AI_UNSAFE_OUTPUT";
              } else {
                interpretation = candidate;
                used = result;
                fallbackReason = null;
              }
            }
          } catch (err) {
            fallbackReason = err?.code || "AI_ERROR";
            console.warn("[ai] Forecast fallback:", fallbackReason, err?.message);
          }
        }

        if (!interpretation) {
          interpretation = buildFallbackForecast(facts);
        }

        return {
          facts,
          interpretation,
          meta: aiMeta({ ...used, fallbackReason }, filter, { cached: false }),
        };
      });
    },

    async askQuestion(rawInput = {}) {
      const question = typeof rawInput.question === "string" ? rawInput.question.trim() : "";
      if (!question) {
        throw createAuthError(400, "QUESTION_REQUIRED", "A non-empty question is required.");
      }
      if (question.length > MAX_QUESTION_LENGTH) {
        throw createAuthError(
          400,
          "QUESTION_TOO_LONG",
          `Question must be at most ${MAX_QUESTION_LENGTH} characters.`
        );
      }

      const filter = normalizeFilterParams(rawInput);
      const history = sanitizeHistory(rawInput.history);

      // A bare greeting needs no data and no model call, which saves quota.
      if (isSmallTalk(question)) {
        return {
          answer: SMALL_TALK_REPLY,
          dataUsed: null,
          meta: aiMeta({ source: "builtin", provider: null, model: null }, filter, { cached: false }),
        };
      }

      const produce = async () => {
        const snapshot = await getVerifiedMetricsSnapshot(filter);
        const anomalies = computeAnomalyFlags(snapshot);
        const dataUsed = {
          range: snapshot.range,
          comparisonRange: snapshot.comparisonRange ?? null,
          kpis: snapshot.kpis,
          deltasPct: snapshot.deltasPct ?? null,
          anomalies,
          paymentBreakdown: snapshot.paymentBreakdown ?? [],
          peakHours: busiestHours(snapshot.peakHours),
          menuEngineering: snapshot.menuEngineering,
          performance: compactPerformance(snapshot.performance),
        };

        let answer = "";
        let used = { source: "fallback", provider: null, model: null };
        let fallbackReason = llm.isConfigured ? null : NOT_CONFIGURED;
        if (llm.isConfigured) {
          try {
            const result = await callLlm("text", {
              systemInstruction: `${SYSTEM_RULES} ${METRIC_NOTES} ${QNA_RULES}\nVerified metrics JSON:\n${JSON.stringify(dataUsed)}`,
              contents: [...history, { role: "user", content: question }],
              maxOutputTokens: 600,
            });
            const checked = validateQnaAnswer(result.value);
            if (checked) {
              answer = checked;
              used = result;
              fallbackReason = null;
            } else {
              fallbackReason = "AI_UNSAFE_OUTPUT";
            }
          } catch (err) {
            fallbackReason = err?.code || "AI_ERROR";
            console.warn("[ai] QnA fallback:", fallbackReason, err?.message);
          }
        }

        if (!answer) {
          answer = buildFallbackQna(question, dataUsed);
        }

        return {
          answer,
          dataUsed,
          meta: aiMeta({ ...used, fallbackReason }, filter, { cached: false }),
        };
      };

      // A first question (no history) depends only on the filter and its
      // wording, so owners clicking the same starter prompt share one answer.
      // Only AI answers are cached; a fallback is retried on the next ask.
      if (history.length === 0) {
        const { forceRefresh, ...cacheFilter } = filter;
        const normalizedQuestion = question.toLowerCase().replace(/\s+/g, " ").replace(/[?!.]+$/, "");
        const cacheKey = JSON.stringify({ endpoint: "qna", ...cacheFilter, question: normalizedQuestion });
        return withResponseCache(cacheKey, forceRefresh, produce, (result) =>
          result.meta.source === "fallback" ? 0 : ttlMs
        );
      }
      return produce();
    },
  };
}

export const aiService = createAiService({ analytics: analyticsService });
