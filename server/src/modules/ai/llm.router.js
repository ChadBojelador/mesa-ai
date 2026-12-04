/**
 * Routes LLM calls across several providers (for example Gemini Flash, a
 * backup OpenAI-compatible API, then Gemini Flash-Lite) so one provider's
 * rate limit, outage, or slow response does not take the AI Advisor down.
 *
 * - Failover: providers are tried in order until one answers.
 * - Cooldown: a provider that is rate limited, times out, or is misconfigured
 *   is skipped by every request until its cooldown ends, so concurrent owners
 *   do not each wait for the same timeout.
 * - Concurrency cap: at most `maxConcurrency` calls run at once; the rest
 *   queue for up to `queueTimeoutMs`, which smooths bursts under provider RPM limits.
 * - Deadline: one request never spends more than `deadlineMs` across attempts.
 * - Daily token budget (optional): once spent, calls fail fast and the AI
 *   service serves its deterministic fallback until the next Manila day.
 *
 * Every provider exposes `complete({ kind, systemInstruction, contents,
 * maxOutputTokens, temperature, timeoutMs })` → `{ value, totalTokens }`.
 */

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;

function routerError(code, message, statusCode = 503, extra = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  Object.assign(error, extra);
  return error;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** How long to skip a provider after this error (0 = do not skip). */
export function cooldownMsForError(error) {
  // Only the provider's HTTP status counts. Clients also tag their own
  // content errors (malformed JSON, empty answer) with statusCode 502, and
  // those must not take the provider out of rotation.
  const status = Number(error?.upstreamStatus || 0);
  const code = String(error?.code || "");
  if (status === 429 || code.endsWith("_RATE_LIMITED")) {
    return clamp(Number(error?.retryAfterMs) || MINUTE, 5000, 15 * MINUTE);
  }
  if (code.endsWith("_TIMEOUT") || code.endsWith("_NETWORK_ERROR")) return 30 * 1000;
  if (status >= 500) return 30 * 1000;
  // Bad key, no access, or unknown model: retrying will not help soon.
  if (status === 401 || status === 403 || status === 404) return 10 * MINUTE;
  if (status === 400 && /api key/i.test(String(error?.message || ""))) return 10 * MINUTE;
  // Content problems (malformed JSON, truncated, empty, blocked) are per-request.
  return 0;
}

/** Timeouts, network errors, and provider 5xx: often a one-off. */
export function isTransientError(error) {
  const code = String(error?.code || "");
  return (
    code.endsWith("_TIMEOUT") ||
    code.endsWith("_NETWORK_ERROR") ||
    Number(error?.upstreamStatus || 0) >= 500
  );
}

function manilaDay(nowMs) {
  return new Date(nowMs + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

export function createLlmRouter({
  providers = [],
  maxConcurrency = 8,
  // Queue time counts against the request's deadline, so this is only an upper bound.
  queueTimeoutMs = 15000,
  attemptTimeoutMs = 12000,
  deadlineMs = 24000,
  minAttemptMs = 2500,
  dailyTokenBudget = 0,
  // A single slow reply should not take a provider away from every owner, so
  // transient errors only start a cooldown after this many in a row. Rate
  // limits and configuration errors start one immediately.
  transientFailuresBeforeCooldown = 2,
  now = Date.now,
  logger = console,
} = {}) {
  const configured = providers.filter((provider) => provider?.isConfigured);
  const state = new Map(
    providers.map((provider) => [
      provider,
      { cooldownUntil: 0, consecutiveTransient: 0, lastErrorCode: null, lastErrorAt: null, requests: 0, failures: 0, tokens: 0 },
    ])
  );
  const daily = { day: manilaDay(now()), tokens: 0, requests: 0 };

  let active = 0;
  const queue = [];

  function rollDay() {
    const today = manilaDay(now());
    if (today !== daily.day) {
      daily.day = today;
      daily.tokens = 0;
      daily.requests = 0;
    }
  }

  function acquire(waitMs) {
    if (active < maxConcurrency) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = {
        grant() {
          clearTimeout(timer);
          active += 1;
          resolve();
        },
      };
      const timer = setTimeout(() => {
        const index = queue.indexOf(entry);
        if (index >= 0) queue.splice(index, 1);
        reject(routerError("AI_BUSY", "The AI service is busy. Please try again in a moment."));
      }, Math.max(0, waitMs));
      queue.push(entry);
    });
  }

  function release() {
    active -= 1;
    const next = queue.shift();
    if (next) next.grant();
  }

  function readyProviders() {
    const t = now();
    return configured.filter((provider) => state.get(provider).cooldownUntil <= t);
  }

  async function complete({ kind = "text", deadlineMs: callDeadlineMs, ...options } = {}) {
    if (configured.length === 0) {
      throw routerError("AI_NOT_CONFIGURED", "No AI provider is configured on the server.");
    }
    rollDay();
    if (dailyTokenBudget > 0 && daily.tokens >= dailyTokenBudget) {
      throw routerError("AI_DAILY_BUDGET_EXHAUSTED", "Today's AI token budget is used up.");
    }
    if (readyProviders().length === 0) {
      throw routerError("AI_PROVIDERS_COOLING_DOWN", "Every AI provider is temporarily unavailable.");
    }

    const deadline = now() + (callDeadlineMs ?? deadlineMs);
    // Leave room for at least one real attempt after waiting in the queue.
    await acquire(Math.min(queueTimeoutMs, deadline - now() - minAttemptMs));
    try {
      let lastError = null;
      // Re-read after queueing: another request may have cooled a provider down.
      for (const provider of readyProviders()) {
        const remaining = deadline - now();
        if (remaining < minAttemptMs) {
          lastError ??= routerError("AI_DEADLINE_EXCEEDED", "The AI request ran out of time.", 504);
          break;
        }
        const st = state.get(provider);
        st.requests += 1;
        daily.requests += 1;
        try {
          const result = await provider.complete({
            ...options,
            kind,
            // A provider may set its own per-attempt limit (the slower backup does).
            timeoutMs: Math.min(provider.attemptTimeoutMs ?? attemptTimeoutMs, remaining),
          });
          const tokens = Number(result?.totalTokens) || 0;
          st.tokens += tokens;
          daily.tokens += tokens;
          st.consecutiveTransient = 0;
          return {
            value: result.value,
            provider: provider.name,
            providerKind: provider.kind,
            // A provider with its own fallback list reports the model that answered.
            model: result.model ?? provider.model,
            totalTokens: tokens,
          };
        } catch (error) {
          st.failures += 1;
          st.lastErrorCode = error?.code || "AI_PROVIDER_ERROR";
          st.lastErrorAt = new Date(now()).toISOString();
          let cooldown = cooldownMsForError(error);
          if (isTransientError(error)) {
            st.consecutiveTransient += 1;
            if (st.consecutiveTransient < transientFailuresBeforeCooldown) cooldown = 0;
          }
          if (cooldown > 0) {
            st.cooldownUntil = now() + cooldown;
            st.consecutiveTransient = 0;
          }
          logger?.warn?.(
            `[ai] ${provider.name}/${provider.model} failed (${st.lastErrorCode})${cooldown ? `; skipping it for ${Math.round(cooldown / 1000)}s` : ""}:`,
            error?.message
          );
          lastError = error;
        }
      }
      throw lastError ?? routerError("AI_PROVIDERS_COOLING_DOWN", "Every AI provider is temporarily unavailable.");
    } finally {
      release();
    }
  }

  const first = configured[0] ?? providers[0];

  return {
    isConfigured: configured.length > 0,
    model: first?.model ?? null,
    complete,
    async generateText(options) {
      return (await complete({ ...options, kind: "text" })).value;
    },
    async generateJson(options) {
      return (await complete({ ...options, kind: "json" })).value;
    },
    getStatus() {
      rollDay();
      const t = now();
      return {
        providers: providers.map((provider) => {
          const st = state.get(provider);
          return {
            name: provider.name,
            kind: provider.kind,
            model: provider.model,
            configured: Boolean(provider.isConfigured),
            available: Boolean(provider.isConfigured) && st.cooldownUntil <= t,
            cooldownSeconds: st.cooldownUntil > t ? Math.ceil((st.cooldownUntil - t) / 1000) : 0,
            lastErrorCode: st.lastErrorCode,
            lastErrorAt: st.lastErrorAt,
            requests: st.requests,
            failures: st.failures,
            tokens: st.tokens,
          };
        }),
        usage: {
          day: daily.day,
          requests: daily.requests,
          tokens: daily.tokens,
          dailyTokenBudget: dailyTokenBudget || null,
        },
        concurrency: { active, queued: queue.length, max: maxConcurrency },
      };
    },
  };
}
