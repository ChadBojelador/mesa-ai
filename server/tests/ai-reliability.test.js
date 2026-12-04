import test from "node:test";
import assert from "node:assert/strict";
import { createGeminiClient, supportsZeroThinkingBudget, thinkingConfigFor } from "../src/modules/ai/gemini.client.js";
import { createOpenAiCompatibleClient, parseModelList, providerNameFromBaseUrl, rateLimitResetMs } from "../src/modules/ai/openai-compatible.client.js";
import { cooldownMsForError, createLlmRouter } from "../src/modules/ai/llm.router.js";
import { buildDefaultProviders } from "../src/modules/ai/ai.providers.js";
import { parseRetryAfterMs, toPlainText, trimToLastSentence } from "../src/modules/ai/llm-text.js";
import {
  buildFallbackQna,
  computeAnomalyFlags,
  computeBaselineForecast,
  createAiService,
  detectQnaIntents,
  sanitizeHistory,
  validateQnaAnswer,
} from "../src/modules/ai/ai.service.js";

const PREVIEW = { from: "2026-11-19", to: "2026-11-25", sourceMode: "preview" };
const silentLogger = { warn() {} };

function geminiResponse(text, extra = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] }, ...extra }], usageMetadata: { totalTokenCount: 42 } }),
  };
}

/** Fake provider for router tests. `behaviour` is called once per attempt. */
function fakeProvider(name, behaviour, { kind = "gemini", model = `${name}-model` } = {}) {
  const provider = {
    name,
    kind,
    model,
    isConfigured: true,
    calls: [],
    async complete(options) {
      provider.calls.push(options);
      return behaviour(options, provider.calls.length);
    },
  };
  return provider;
}

function providerError(code, extra = {}) {
  return Object.assign(new Error(code), { code, ...extra });
}

// ── Text helpers ────────────────────────────────────────────────────────────

test("trimToLastSentence keeps complete sentences and ignores decimal points", () => {
  assert.equal(trimToLastSentence("Margin is 61.93%. Your top items are Chicken Adobo and"), "Margin is 61.93%.");
  assert.equal(trimToLastSentence("Your top items are Chicken Adobo and"), "");
  assert.equal(trimToLastSentence("Sales rose 12.4"), "");
});

test("toPlainText removes Markdown emphasis and turns bullets into dots", () => {
  assert.equal(toPlainText("## Summary\n**Gross Sales:** PHP 84,250\n- one\n* two"), "Summary\nGross Sales: PHP 84,250\n• one\n• two");
});

test("parseRetryAfterMs reads seconds, Google durations, and HTTP dates", () => {
  assert.equal(parseRetryAfterMs("30"), 30000);
  assert.equal(parseRetryAfterMs("41s"), 41000);
  assert.equal(parseRetryAfterMs("1.5s"), 1500);
  assert.equal(parseRetryAfterMs(new Date(10_000).toUTCString(), 4_000), 6000);
  assert.equal(parseRetryAfterMs(undefined), null);
});

// ── Gemini client ───────────────────────────────────────────────────────────

test("Gemini client only sends a zero thinking budget to Flash models", async () => {
  assert.equal(supportsZeroThinkingBudget("gemini-2.5-flash"), true);
  assert.equal(supportsZeroThinkingBudget("gemini-2.5-flash-lite"), true);
  assert.equal(supportsZeroThinkingBudget("gemini-2.5-pro"), false);

  let body;
  const pro = createGeminiClient({
    apiKey: "k",
    model: "gemini-2.5-pro",
    fetchFn: async (_url, init) => {
      body = JSON.parse(init.body);
      return geminiResponse("hi");
    },
  });
  await pro.generateText({ contents: "hi" });
  assert.equal(body.generationConfig.thinkingConfig, undefined);

  assert.deepEqual(thinkingConfigFor("gemini-2.5-flash"), { thinkingBudget: 0 });
  assert.deepEqual(thinkingConfigFor("gemini-3.5-flash-lite"), { thinkingLevel: "minimal" });
  assert.deepEqual(thinkingConfigFor("gemini-3.5-flash"), { thinkingLevel: "minimal" });
  assert.equal(thinkingConfigFor("gemini-flash-latest"), null);
  assert.equal(thinkingConfigFor("gemini-3.1-pro-preview"), null);
});

test("Gemini client retries once without thinkingConfig when the model rejects it", async () => {
  const bodies = [];
  const client = createGeminiClient({
    apiKey: "k",
    model: "gemini-3.5-flash",
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (body.generationConfig.thinkingConfig) {
        return { ok: false, status: 400, json: async () => ({ error: { message: "Thinking level MINIMAL is not supported for this model." } }) };
      }
      return geminiResponse("Fine.");
    },
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await client.generateText({ contents: "q" }), "Fine.");
    assert.equal(await client.generateText({ contents: "q" }), "Fine.");
  } finally {
    console.warn = warn;
  }
  assert.equal(bodies.length, 3, "the setting is dropped for later calls too");
});

test("Gemini client trims a MAX_TOKENS answer and rejects truncated JSON", async () => {
  const truncated = (text) =>
    createGeminiClient({ apiKey: "k", fetchFn: async () => geminiResponse(text, { finishReason: "MAX_TOKENS" }) });

  assert.equal(await truncated("Margin is 61.93%. Your top items are").generateText({ contents: "q" }), "Margin is 61.93%.");
  await assert.rejects(() => truncated("Your top items are").generateText({ contents: "q" }), (e) => e.code === "GEMINI_TRUNCATED");
  await assert.rejects(() => truncated('{"summary":"cut').generateJson({ contents: "q" }), (e) => e.code === "GEMINI_TRUNCATED");
});

test("Gemini client reports token usage and the 429 retry delay", async () => {
  const ok = createGeminiClient({ apiKey: "k", fetchFn: async () => geminiResponse("Hello.") });
  assert.deepEqual(await ok.complete({ kind: "text", contents: "q" }), { value: "Hello.", totalTokens: 42 });

  const limited = createGeminiClient({
    apiKey: "k",
    fetchFn: async () => ({
      ok: false,
      status: 429,
      headers: { get: () => null },
      json: async () => ({
        error: {
          message: "Quota exceeded",
          details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "41s" }],
        },
      }),
    }),
  });
  await assert.rejects(
    () => limited.generateText({ contents: "q" }),
    (e) => e.code === "GEMINI_RATE_LIMITED" && e.retryAfterMs === 41000 && e.upstreamStatus === 429
  );
});

test("Gemini client uses a per-call timeout", async () => {
  const slow = createGeminiClient({
    apiKey: "k",
    fetchFn: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason));
      }),
  });
  await assert.rejects(
    () => slow.generateText({ contents: "q", timeoutMs: 20 }),
    (e) => e.code === "GEMINI_TIMEOUT" && e.message.includes("20ms")
  );
});

// ── Backup (OpenAI-compatible) client ───────────────────────────────────────

test("backup client calls chat completions with a system message and JSON mode", async () => {
  let seen;
  const client = createOpenAiCompatibleClient({
    apiKey: "backup-key",
    baseUrl: "https://api.mistral.ai/v1",
    model: "mistral-small-latest, other-model",
    fetchFn: async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) };
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: '{"summary":"ok"}' }, finish_reason: "stop" }], usage: { total_tokens: 17 } }),
      };
    },
  });
  assert.equal(client.name, "mistral");
  assert.equal(client.kind, "backup");
  assert.equal(client.model, "mistral-small-latest");

  const result = await client.complete({
    kind: "json",
    systemInstruction: "Return JSON.",
    contents: [{ role: "user", content: "q1" }, { role: "assistant", content: "a1" }, { role: "user", content: "q2" }],
  });
  assert.deepEqual(result, { value: { summary: "ok" }, totalTokens: 17 });
  assert.equal(seen.url, "https://api.mistral.ai/v1/chat/completions");
  assert.equal(seen.headers.Authorization, "Bearer backup-key");
  assert.deepEqual(seen.body.response_format, { type: "json_object" });
  assert.deepEqual(seen.body.messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  // Only OpenRouter understands these, so other providers never get them.
  assert.equal(seen.body.model, "mistral-small-latest");
  assert.equal(seen.body.models, undefined);
  assert.equal(seen.body.reasoning, undefined);
  assert.equal(seen.headers["X-Title"], undefined);
});

test("backup client defaults to OpenRouter with a model fallback list and reasoning off", async () => {
  let seen;
  const client = createOpenAiCompatibleClient({
    apiKey: "or-key",
    fetchFn: async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) };
      return {
        ok: true,
        json: async () => ({
          model: "nvidia/nemotron-3.5-super-vl:free",
          choices: [{ message: { content: "Peak is 12:00." }, finish_reason: "stop" }],
          usage: { total_tokens: 9 },
        }),
      };
    },
  });
  assert.equal(client.name, "openrouter");
  assert.equal(client.model, "baidu/ernie-5.5-flash-preview:free");
  assert.equal(client.attemptTimeoutMs, 20000);
  const result = await client.complete({ kind: "text", contents: "q" });
  assert.deepEqual(result, { value: "Peak is 12:00.", totalTokens: 9, model: "nvidia/nemotron-3.5-super-vl:free" });
  assert.equal(seen.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.deepEqual(seen.body.models, ["baidu/ernie-5.5-flash-preview:free", "nvidia/nemotron-3.5-super-vl:free", "openrouter/free"]);
  assert.deepEqual(seen.body.reasoning, { enabled: false });
  assert.equal(seen.headers["X-Title"], "MESA AI");
});

test("backup client turns an OpenRouter 200 error body and X-RateLimit-Reset into a timed rate limit", async () => {
  const resetAt = Date.now() + 40_000;
  const client = createOpenAiCompatibleClient({
    apiKey: "k",
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ error: { code: 429, message: "Rate limit exceeded: free-models-per-day", metadata: { headers: { "X-RateLimit-Reset": String(resetAt) } } } }),
    }),
  });
  await assert.rejects(
    () => client.generateText({ contents: "q" }),
    (e) => e.code === "AI_BACKUP_RATE_LIMITED" && e.upstreamStatus === 429 && e.retryAfterMs > 35_000 && e.retryAfterMs <= 40_000
  );
  assert.equal(rateLimitResetMs({ get: (h) => (h === "x-ratelimit-reset" ? "1000" : null) }, null, 400_000), 600_000);
  assert.deepEqual(parseModelList(" a, b ,a,, "), ["a", "b"]);
});

test("backup client maps 429 with Retry-After and names providers from their URL", async () => {
  const client = createOpenAiCompatibleClient({
    apiKey: "k",
    baseUrl: "https://openrouter.ai/api/v1/",
    fetchFn: async () => ({ ok: false, status: 429, headers: { get: () => "12" }, json: async () => ({}) }),
  });
  assert.equal(client.name, "openrouter");
  await assert.rejects(() => client.generateText({ contents: "q" }), (e) => e.code === "AI_BACKUP_RATE_LIMITED" && e.retryAfterMs === 12000);
  assert.equal(providerNameFromBaseUrl("not a url"), "backup");
});

// ── Provider chain ──────────────────────────────────────────────────────────

test("buildDefaultProviders orders Gemini, backup, then the second Gemini model", () => {
  const names = (config) => buildDefaultProviders(config).map((p) => `${p.name}:${p.model}`);
  assert.deepEqual(
    names({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-2.5-flash", GEMINI_FALLBACK_MODEL: "gemini-3.5-flash-lite", AI_BACKUP_API_KEY: "b" }),
    ["gemini:gemini-2.5-flash", "openrouter:baidu/ernie-5.5-flash-preview:free", "gemini-fallback:gemini-3.5-flash-lite"]
  );
  assert.deepEqual(names({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-2.5-flash", GEMINI_FALLBACK_MODEL: "none" }), ["gemini:gemini-2.5-flash"]);
  assert.deepEqual(
    names({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-2.5-flash", GEMINI_FALLBACK_MODEL: "gemini-2.5-flash" }),
    ["gemini:gemini-2.5-flash"]
  );
});

test("router fails over to the next provider and cools the failed one down for everyone", async () => {
  let clock = 1_000_000;
  const primary = fakeProvider("gemini", () => {
    throw providerError("GEMINI_RATE_LIMITED", { statusCode: 429, retryAfterMs: 20000 });
  });
  const backup = fakeProvider("openrouter", () => ({ value: "From backup.", totalTokens: 10 }), { kind: "backup" });
  const router = createLlmRouter({ providers: [primary, backup], now: () => clock, logger: silentLogger });

  const first = await router.complete({ kind: "text", contents: "q" });
  assert.deepEqual(first, { value: "From backup.", provider: "openrouter", providerKind: "backup", model: "openrouter-model", totalTokens: 10 });

  // While cooling down, the next owner goes straight to the backup.
  await router.complete({ kind: "text", contents: "q" });
  assert.equal(primary.calls.length, 1);
  assert.equal(backup.calls.length, 2);
  const status = router.getStatus();
  assert.equal(status.providers[0].available, false);
  assert.equal(status.providers[0].cooldownSeconds, 20);
  assert.equal(status.providers[0].lastErrorCode, "GEMINI_RATE_LIMITED");
  assert.equal(status.usage.tokens, 20);

  clock += 20_001;
  await router.complete({ kind: "text", contents: "q" });
  assert.equal(primary.calls.length, 2);
});

test("router does not cool a provider down for a one-off bad response", async () => {
  const flaky = fakeProvider("gemini", (_o, n) => {
    if (n === 1) throw providerError("GEMINI_INVALID_JSON", { statusCode: 502 });
    return { value: { ok: true }, totalTokens: 1 };
  });
  const backup = fakeProvider("openrouter", () => ({ value: { ok: "backup" }, totalTokens: 1 }), { kind: "backup" });
  const router = createLlmRouter({ providers: [flaky, backup], logger: silentLogger });
  assert.deepEqual((await router.complete({ kind: "json", contents: "q" })).value, { ok: "backup" });
  assert.deepEqual((await router.complete({ kind: "json", contents: "q" })).value, { ok: true });
  assert.equal(cooldownMsForError(providerError("GEMINI_TIMEOUT")), 30000);
  assert.equal(cooldownMsForError({ code: "GEMINI_API_ERROR", upstreamStatus: 404 }), 600000);
  assert.equal(cooldownMsForError({ code: "GEMINI_API_ERROR", upstreamStatus: 400, message: "API key not valid" }), 600000);
  assert.equal(cooldownMsForError({ code: "GEMINI_API_ERROR", upstreamStatus: 400, message: "bad turn order" }), 0);
});

test("router gives each attempt the remaining deadline and stops when time runs out", async () => {
  let clock = 0;
  const slow = fakeProvider("gemini", () => {
    clock += 12_000;
    throw providerError("GEMINI_TIMEOUT");
  });
  const slowBackup = fakeProvider("openrouter", () => {
    clock += 11_000;
    throw providerError("AI_BACKUP_TIMEOUT");
  }, { kind: "backup" });
  const third = fakeProvider("gemini-fallback", () => ({ value: "late", totalTokens: 1 }));
  const router = createLlmRouter({
    providers: [slow, slowBackup, third],
    transientFailuresBeforeCooldown: 1,
    attemptTimeoutMs: 12_000,
    deadlineMs: 24_000,
    now: () => clock,
    logger: silentLogger,
  });
  await assert.rejects(() => router.complete({ kind: "text", contents: "q" }), (e) => e.code === "AI_BACKUP_TIMEOUT");
  assert.equal(slow.calls[0].timeoutMs, 12_000);
  assert.equal(slowBackup.calls[0].timeoutMs, 12_000);
  assert.equal(third.calls.length, 0, "1s left is below the minimum attempt time");

  // Both timed-out providers are cooling down, so the next request goes to the third.
  assert.equal((await router.complete({ kind: "text", contents: "q" })).value, "late");
});

test("router caps concurrent calls and fails fast when the queue wait runs out", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let running = 0;
  let maxRunning = 0;
  const provider = fakeProvider("gemini", async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await gate;
    running -= 1;
    return { value: "ok", totalTokens: 1 };
  });
  const router = createLlmRouter({ providers: [provider], maxConcurrency: 2, queueTimeoutMs: 30, logger: silentLogger });

  const a = router.complete({ contents: "q" });
  const b = router.complete({ contents: "q" });
  const c = router.complete({ contents: "q" });
  await assert.rejects(c, (e) => e.code === "AI_BUSY");
  assert.equal(router.getStatus().concurrency.active, 2);
  release();
  await Promise.all([a, b]);
  assert.equal(maxRunning, 2);

  // A queued call runs as soon as a slot frees up.
  let releaseOne;
  const gate2 = new Promise((resolve) => { releaseOne = resolve; });
  const p2 = fakeProvider("gemini", async () => { await gate2; return { value: "ok", totalTokens: 1 }; });
  const r2 = createLlmRouter({ providers: [p2], maxConcurrency: 1, queueTimeoutMs: 1000, logger: silentLogger });
  const first = r2.complete({ contents: "q" });
  const queued = r2.complete({ contents: "q" });
  assert.equal(r2.getStatus().concurrency.queued, 1);
  releaseOne();
  assert.equal((await queued).value, "ok");
  await first;
});

test("router stops calling providers once the daily token budget is spent, then resets next day", async () => {
  let clock = Date.parse("2026-12-05T02:00:00Z");
  const provider = fakeProvider("gemini", () => ({ value: "ok", totalTokens: 600 }));
  const router = createLlmRouter({ providers: [provider], dailyTokenBudget: 1000, now: () => clock, logger: silentLogger });
  await router.complete({ contents: "q" });
  await router.complete({ contents: "q" });
  await assert.rejects(() => router.complete({ contents: "q" }), (e) => e.code === "AI_DAILY_BUDGET_EXHAUSTED");
  assert.equal(provider.calls.length, 2);

  clock = Date.parse("2026-12-05T16:00:01Z"); // just after midnight in Manila
  await router.complete({ contents: "q" });
  assert.equal(provider.calls.length, 3);
});

test("router reports when no provider is configured or all are cooling down", async () => {
  const empty = createLlmRouter({ providers: [{ name: "gemini", isConfigured: false }] });
  assert.equal(empty.isConfigured, false);
  await assert.rejects(() => empty.complete({ contents: "q" }), (e) => e.code === "AI_NOT_CONFIGURED");

  const down = fakeProvider("gemini", () => { throw providerError("GEMINI_TIMEOUT"); });
  const router = createLlmRouter({ providers: [down], logger: silentLogger });
  await assert.rejects(() => router.complete({ contents: "q" }), (e) => e.code === "GEMINI_TIMEOUT");
  await assert.rejects(() => router.complete({ contents: "q" }), (e) => e.code === "GEMINI_TIMEOUT");
  await assert.rejects(() => router.complete({ contents: "q" }), (e) => e.code === "AI_PROVIDERS_COOLING_DOWN");
  assert.equal(down.calls.length, 2);
});

test("router keeps a provider after one timeout but cools it down after two in a row", async () => {
  const outcomes = ["timeout", "ok", "timeout", "timeout"];
  const flaky = fakeProvider("gemini", () => {
    if (outcomes.shift() === "timeout") throw providerError("GEMINI_TIMEOUT");
    return { value: "gemini", totalTokens: 1 };
  });
  const backup = fakeProvider("openrouter", () => ({ value: "backup", totalTokens: 1 }), { kind: "backup" });
  const router = createLlmRouter({ providers: [flaky, backup], logger: silentLogger });

  assert.equal((await router.complete({ contents: "q" })).value, "backup"); // timeout 1
  assert.equal((await router.complete({ contents: "q" })).value, "gemini"); // still in rotation; success resets
  assert.equal((await router.complete({ contents: "q" })).value, "backup"); // timeout 1 again
  assert.equal(router.getStatus().providers[0].available, true);
  assert.equal((await router.complete({ contents: "q" })).value, "backup"); // timeout 2 in a row
  assert.equal(router.getStatus().providers[0].available, false);
  await router.complete({ contents: "q" });
  assert.equal(flaky.calls.length, 4, "skipped while cooling down");
});

// ── AI service: Q&A ─────────────────────────────────────────────────────────

test("askQuestion gives the model peak hours, kitchen and cashier times, and payment mix", async () => {
  let systemInstruction = "";
  const service = createAiService({
    llm: { isConfigured: true, model: "m", async generateText(o) { systemInstruction = o.systemInstruction; return "Peak is 12:00."; } },
  });
  const res = await service.askQuestion({ ...PREVIEW, question: "What are our peak hours?" });
  for (const key of ["peakHours", "avgPrepSeconds", "avgHandlingSeconds", "paymentBreakdown", "comparisonRange", "menuEngineering"]) {
    assert.ok(systemInstruction.includes(key), `${key} missing from the prompt`);
  }
  assert.ok(systemInstruction.includes("percentage points"));
  assert.equal(res.dataUsed.peakHours[0].hourLabel, "12:00", "busiest hour first");
  assert.equal(res.dataUsed.performance.kitchen.avgPrepSeconds, 480);
});

test("askQuestion reports which provider answered", async () => {
  const service = createAiService({
    llm: { isConfigured: true, model: "gemini-2.5-flash", async complete() { return { value: "OK.", provider: "openrouter", providerKind: "backup", model: "llama" }; } },
  });
  const res = await service.askQuestion({ ...PREVIEW, question: "How are sales?" });
  assert.equal(res.meta.source, "backup");
  assert.equal(res.meta.provider, "openrouter");
  assert.equal(res.meta.model, "llama");
});

test("askQuestion replaces an answer that uses net profit wording and strips Markdown", async () => {
  const answers = ["Your net profit is PHP 52,180.", "**Gross profit:** PHP 52,180\n- up 14.1%"];
  const service = createAiService({
    llm: { isConfigured: true, model: "m", async generateText() { return answers.shift(); } },
  });
  const unsafe = await service.askQuestion({ ...PREVIEW, question: "What is our net profit?" });
  assert.equal(unsafe.meta.source, "fallback");
  assert.equal(unsafe.meta.fallbackReason, "AI_UNSAFE_OUTPUT");
  assert.match(unsafe.answer, /not net profit/);
  assert.doesNotMatch(unsafe.answer.replace(/not net profit/g, ""), /net profit/i);

  const clean = await service.askQuestion({ ...PREVIEW, question: "How much gross profit?" });
  assert.equal(clean.answer, "Gross profit: PHP 52,180\n• up 14.1%");
  assert.equal(validateQnaAnswer("Net margin was fine."), null);
});

test("askQuestion shares answers to identical first questions but never caches fallbacks", async () => {
  let calls = 0;
  let fail = false;
  const service = createAiService({
    llm: {
      isConfigured: true,
      model: "m",
      async generateText() {
        calls += 1;
        if (fail) throw providerError("GEMINI_TIMEOUT");
        await new Promise((r) => setTimeout(r, 10));
        return `Answer ${calls}.`;
      },
    },
  });
  const q = { ...PREVIEW, question: "Which menu items should we promote right now?" };
  const [a, b] = await Promise.all([service.askQuestion(q), service.askQuestion({ ...q, question: "which menu items should we promote right now" })]);
  assert.equal(calls, 1);
  assert.equal(a.answer, b.answer);
  const cached = await service.askQuestion(q);
  assert.equal(cached.meta.cached, true);
  assert.equal(calls, 1);

  // Follow-ups depend on the conversation, so they are not cached.
  await service.askQuestion({ ...q, history: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }] });
  assert.equal(calls, 2);

  fail = true;
  const other = { ...PREVIEW, question: "What are our peak hours?" };
  assert.equal((await service.askQuestion(other)).meta.source, "fallback");
  await service.askQuestion(other);
  assert.equal(calls, 4, "a fallback answer is retried, not served from cache");
});

test("briefing, forecast, and questions for one filter share a single analytics load", async () => {
  let loads = 0;
  const analytics = {
    async getAnalyticsSnapshot() {
      loads += 1;
      return {
        range: { from: "2026-12-01", to: "2026-12-05" },
        kpis: { grossSales: 1000, grossProfit: 600, grossMarginPct: 60, paidOrdersCount: 5, cancelledOrExpiredCount: 0, averageOrderValue: 200 },
        deltasPct: null,
        menuEngineering: {},
        peakHours: [],
        performance: {},
      };
    },
  };
  const service = createAiService({ llm: { isConfigured: false, model: null }, analytics });
  const filter = { from: "2026-12-01", to: "2026-12-05" };
  await Promise.all([service.getBriefing(filter), service.getForecast(filter), service.askQuestion({ ...filter, question: "Sales?" })]);
  await service.askQuestion({ ...filter, question: "Margin?" });
  assert.equal(loads, 1);
  await service.getBriefing({ ...filter, forceRefresh: true });
  assert.equal(loads, 2);
});

test("briefing fallbacks caused by provider errors are cached only briefly", async () => {
  let fail = true;
  let calls = 0;
  const service = createAiService({
    fallbackTtlMs: 1,
    llm: {
      isConfigured: true,
      model: "m",
      async generateJson() {
        calls += 1;
        if (fail) throw providerError("GEMINI_RATE_LIMITED");
        return { summary: "Recovered.", alerts: [], watchItems: [] };
      },
    },
  });
  const first = await service.getBriefing(PREVIEW);
  assert.equal(first.meta.fallbackReason, "GEMINI_RATE_LIMITED");
  fail = false;
  await new Promise((r) => setTimeout(r, 5));
  const second = await service.getBriefing(PREVIEW);
  assert.equal(second.meta.source, "gemini");
  assert.equal(second.interpretation.summary, "Recovered.");
  assert.equal(calls, 2);
});

// ── Fallback answers ────────────────────────────────────────────────────────

test("fallback answers every starter prompt with the topic it asks about", async () => {
  const service = createAiService({ llm: { isConfigured: false, model: null } });
  const ask = async (question) => (await service.askQuestion({ ...PREVIEW, question })).answer;

  const margin = await ask("Why did gross margin change in this period?");
  assert.match(margin, /61\.93% gross margin \(\+0\.92 percentage points vs 2026-11-12 to 2026-11-18\)/);

  const menu = await ask("Which menu items should we promote right now?");
  assert.match(menu, /Chicken Adobo Rice Meal/);
  assert.match(menu, /Iced Tea, high margin but rarely ordered/);

  const ops = await ask("How are cancellations and kitchen prep times trending?");
  assert.match(ops, /11 cancelled or expired orders/);
  assert.match(ops, /8 min of prep/);

  assert.match(await ask("What are our peak hours?"), /Busiest hours: 12:00 \(42 orders\)/);
  assert.match(await ask("What percent was paid by GCash?"), /gcash 43\.09%/);
  assert.match(await ask("How fast are cashiers?"), /averaging 42s each/);
  assert.match(await ask("Magkano ang kinita natin?"), /Gross profit is PHP 52,180/);
});

test("fallback says there is no comparison instead of claiming a 0% change", () => {
  const answer = buildFallbackQna("what is our margin?", {
    range: { from: "2026-12-01", to: "2026-12-05" },
    kpis: { grossSales: 1000, grossProfit: 600, grossMarginPct: 60, paidOrdersCount: 5 },
    deltasPct: { grossMarginPct: null },
    anomalies: { cancellationRatePct: 0 },
  });
  assert.match(answer, /no prior-period comparison available/);
  assert.doesNotMatch(answer, /0% vs/);
});

test("detectQnaIntents does not read 'cashier' as a cash payment question", () => {
  assert.deepEqual(detectQnaIntents("How fast is the cashier?"), ["cashier"]);
  assert.deepEqual(detectQnaIntents("cash vs gcash"), ["payment"]);
});

// ── Smaller fixes ───────────────────────────────────────────────────────────

test("sanitizeHistory keeps 8 messages, starts on an owner turn, and allows longer answers", () => {
  const history = [
    { role: "assistant", content: "orphan" },
    ...Array.from({ length: 9 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: i % 2 ? "a".repeat(2000) : `q${i}` })),
  ];
  const clean = sanitizeHistory(history);
  assert.equal(clean[0].role, "user");
  assert.ok(clean.length <= 8);
  assert.equal(clean.find((m) => m.role === "assistant").content.length, 1500);
});

test("margin anomaly is worded in percentage points", () => {
  const { flags } = computeAnomalyFlags({ kpis: {}, deltasPct: { grossMarginPct: -4.2 } });
  assert.equal(flags[0].detail, "Gross margin fell 4.2 percentage points vs prior period.");
});

test("preview forecast uses the 7-day sample size whatever range is selected", async () => {
  const service = createAiService({ llm: { isConfigured: false, model: null } });
  const res = await service.getForecast({ from: "2026-11-01", to: "2026-11-30", sourceMode: "preview", horizonDays: 7 });
  assert.equal(res.facts.forecast.observedDays, 7);
  assert.equal(res.facts.forecast.expectedOrders, 248);
  assert.equal(computeBaselineForecast({ range: { from: "2026-11-01", to: "2026-11-30" }, kpis: {} }).observedDays, 30);
});

test("getStatus includes provider health and usage from the router", () => {
  const router = createLlmRouter({ providers: [fakeProvider("gemini", () => ({ value: "x" }))] });
  const status = createAiService({ llm: router }).getStatus();
  assert.equal(status.configured, true);
  assert.equal(status.mode, "ai");
  assert.equal(status.providers[0].name, "gemini");
  assert.deepEqual(Object.keys(status.usage), ["day", "requests", "tokens", "dailyTokenBudget"]);
});

test("a bare greeting gets a short topic list without calling the model", async () => {
  let calls = 0;
  const service = createAiService({ llm: { isConfigured: true, model: "m", async generateText() { calls += 1; return "x"; } } });
  for (const greeting of ["hello", "Hi!", "hey there", "good morning po", "Kumusta?", "thanks", "what can you do?", "Hello MESA AI"]) {
    const res = await service.askQuestion({ ...PREVIEW, question: greeting });
    assert.equal(res.meta.source, "builtin", greeting);
    assert.match(res.answer, /^Hello! I'm MESA AI\. Ask me about/);
    assert.equal(res.dataUsed, null);
  }
  assert.equal(calls, 0);

  // A greeting followed by a real question still goes to the model.
  for (const question of ["hello, how were sales this week?", "Kumusta ang benta?", "hi what are our peak hours"]) {
    const res = await service.askQuestion({ ...PREVIEW, question });
    assert.notEqual(res.meta.source, "builtin", question);
  }
  assert.equal(calls, 3);
  assert.match(buildFallbackQna("hello", {}), /^Hello! I'm MESA AI/);
});

test("router uses a provider's own attempt timeout, capped by the remaining deadline", async () => {
  let clock = 0;
  const gemini = fakeProvider("gemini", () => {
    throw providerError("GEMINI_RATE_LIMITED", { statusCode: 429, retryAfterMs: 30000 });
  });
  const backup = fakeProvider("openrouter", () => ({ value: "ok", totalTokens: 1 }), { kind: "backup" });
  backup.attemptTimeoutMs = 20_000;
  const router = createLlmRouter({ providers: [gemini, backup], attemptTimeoutMs: 12_000, deadlineMs: 24_000, now: () => clock, logger: silentLogger });
  await router.complete({ contents: "q" });
  assert.equal(gemini.calls[0].timeoutMs, 12_000);
  assert.equal(backup.calls[0].timeoutMs, 20_000);

  clock = 0;
  const slowFirst = fakeProvider("gemini", () => {
    clock += 12_000;
    throw providerError("GEMINI_TIMEOUT");
  });
  const backup2 = fakeProvider("openrouter", () => ({ value: "ok", totalTokens: 1 }), { kind: "backup" });
  backup2.attemptTimeoutMs = 20_000;
  const r2 = createLlmRouter({ providers: [slowFirst, backup2], attemptTimeoutMs: 12_000, deadlineMs: 24_000, now: () => clock, logger: silentLogger });
  await r2.complete({ contents: "q" });
  assert.equal(backup2.calls[0].timeoutMs, 12_000, "only 12s of the 24s deadline is left");
});
