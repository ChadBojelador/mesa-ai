import { parseRetryAfterMs, stripJsonFences, trimToLastSentence } from "./llm-text.js";

export const DEFAULT_BACKUP_BASE_URL = "https://openrouter.ai/api/v1";
// OpenRouter tries these in order. Picked from live tests in December 2026
// (ERNIE Flash answered in about 2s, Nemotron Super in about 5s with
// reasoning off). Free models come and go, so the list ends with OpenRouter's
// own free router, which picks any free model available.
export const DEFAULT_BACKUP_MODEL = "baidu/ernie-5.5-flash-preview:free,nvidia/nemotron-3.5-super-vl:free,openrouter/free";
const DEFAULT_TIMEOUT_MS = 25000;
// A free backup that may walk a model list needs longer than Gemini.
export const DEFAULT_BACKUP_ATTEMPT_TIMEOUT_MS = 20000;

function createBackupError(code, message, statusCode = 502, extra = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  Object.assign(error, extra);
  return error;
}

/** Short provider label from the base URL, e.g. "openrouter" or "mistral". */
export function providerNameFromBaseUrl(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname.replace(/^api\./, "");
    return host.split(".")[0] || "backup";
  } catch {
    return "backup";
  }
}

export function isOpenRouterUrl(baseUrl) {
  try {
    return /(^|\.)openrouter\.ai$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** "a, b ,c" → ["a", "b", "c"]; duplicates and blanks removed. */
export function parseModelList(model) {
  return [...new Set(String(model || "").split(",").map((m) => m.trim()).filter(Boolean))];
}

/**
 * When a rate limit resets, in ms from now. Reads Retry-After, then
 * OpenRouter's X-RateLimit-Reset (epoch milliseconds or seconds), which
 * OpenRouter may also repeat inside the error body.
 */
export function rateLimitResetMs(headers, errPayload, now = Date.now()) {
  const fromRetryAfter = parseRetryAfterMs(headers?.get?.("retry-after"), now);
  if (fromRetryAfter !== null) return fromRetryAfter;
  const raw =
    headers?.get?.("x-ratelimit-reset") ??
    errPayload?.error?.metadata?.headers?.["X-RateLimit-Reset"] ??
    errPayload?.error?.metadata?.headers?.["x-ratelimit-reset"];
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  const resetAtMs = value < 1e12 ? value * 1000 : value;
  return Math.max(0, resetAtMs - now);
}

function toChatMessages(systemInstruction, contents) {
  const messages = [];
  if (systemInstruction) messages.push({ role: "system", content: String(systemInstruction) });
  if (typeof contents === "string") {
    messages.push({ role: "user", content: contents });
    return messages;
  }
  if (!Array.isArray(contents) || contents.length === 0) {
    throw createBackupError("AI_BACKUP_INVALID_INPUT", "Contents must be a non-empty string or message array.", 400);
  }
  for (const turn of contents) {
    const text = Array.isArray(turn.parts)
      ? turn.parts.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
      : String(turn.content ?? "");
    messages.push({ role: turn.role === "assistant" || turn.role === "model" ? "assistant" : "user", content: text });
  }
  return messages;
}

/**
 * Backup LLM client for any OpenAI-compatible Chat Completions API
 * (OpenRouter by default; also Mistral, OpenAI, Cerebras, a local Ollama, ...).
 * It has the same `complete` contract as the Gemini client so the router can
 * swap between them.
 *
 * OpenRouter extras: a comma-separated `model` becomes OpenRouter's `models`
 * fallback list, reasoning is switched off (thinking models otherwise used the
 * whole answer budget and returned cut-off text, which OpenRouter does not
 * treat as a failure), and the answer reports which model actually replied.
 */
export function createOpenAiCompatibleClient({
  apiKey,
  baseUrl = DEFAULT_BACKUP_BASE_URL,
  model = DEFAULT_BACKUP_MODEL,
  name,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  // Per-attempt limit the router uses for this provider (see llm.router.js).
  attemptTimeoutMs = DEFAULT_BACKUP_ATTEMPT_TIMEOUT_MS,
  fetchFn = fetch,
} = {}) {
  const trimmedKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const resolvedBase = String(baseUrl || DEFAULT_BACKUP_BASE_URL).trim().replace(/\/+$/, "");
  const openRouter = isOpenRouterUrl(resolvedBase);
  const modelList = parseModelList(model);
  const models = modelList.length ? modelList : parseModelList(DEFAULT_BACKUP_MODEL);
  const primaryModel = models[0];
  const providerName = name || providerNameFromBaseUrl(resolvedBase);

  async function complete({
    kind = "text",
    systemInstruction,
    contents,
    temperature = 0.3,
    maxOutputTokens = 1024,
    timeoutMs: callTimeoutMs,
  }) {
    if (!trimmedKey) {
      throw createBackupError("AI_BACKUP_NOT_CONFIGURED", "AI_BACKUP_API_KEY is not configured on the server.", 503);
    }
    const effectiveTimeoutMs = callTimeoutMs ?? timeoutMs;
    const body = {
      model: primaryModel,
      ...(openRouter && models.length > 1 ? { models } : {}),
      messages: toChatMessages(systemInstruction, contents),
      temperature,
      max_tokens: maxOutputTokens,
      ...(kind === "json" ? { response_format: { type: "json_object" } } : {}),
      ...(openRouter ? { reasoning: { enabled: false } } : {}),
    };

    let payload;
    try {
      const response = await fetchFn(`${resolvedBase}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${trimmedKey}`,
          ...(openRouter ? { "X-Title": "MESA AI" } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });
      if (!response.ok) {
        let detail = "";
        let errPayload = null;
        try {
          errPayload = await response.json();
          detail = errPayload?.error?.message || "";
        } catch {
          // Ignore non-JSON error body
        }
        throw createBackupError(
          response.status === 429 ? "AI_BACKUP_RATE_LIMITED" : "AI_BACKUP_API_ERROR",
          detail ? `${providerName} API error (${response.status}): ${detail}` : `${providerName} API returned status ${response.status}.`,
          response.status === 429 ? 429 : 502,
          { upstreamStatus: response.status, retryAfterMs: rateLimitResetMs(response.headers, errPayload) }
        );
      }
      payload = await response.json();
    } catch (error) {
      if (error?.code?.startsWith?.("AI_BACKUP_")) throw error;
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw createBackupError("AI_BACKUP_TIMEOUT", `${providerName} request timed out after ${effectiveTimeoutMs}ms.`, 504);
      }
      throw createBackupError("AI_BACKUP_NETWORK_ERROR", error?.message || `Failed to reach ${providerName}.`, 502);
    }

    // OpenRouter can answer 200 with an error object when every model failed.
    if (payload?.error && !payload?.choices?.length) {
      const status = Number(payload.error.code) || 502;
      throw createBackupError(
        status === 429 ? "AI_BACKUP_RATE_LIMITED" : "AI_BACKUP_API_ERROR",
        `${providerName} API error (${status}): ${payload.error.message || "unknown error"}`,
        status === 429 ? 429 : 502,
        { upstreamStatus: status, retryAfterMs: rateLimitResetMs(null, payload) }
      );
    }

    const choice = payload?.choices?.[0];
    let text = typeof choice?.message?.content === "string" ? choice.message.content.trim() : "";
    if (choice?.finish_reason === "length") {
      if (kind === "json") throw createBackupError("AI_BACKUP_TRUNCATED", `${providerName} stopped before finishing the JSON output.`);
      text = trimToLastSentence(text);
      if (!text) throw createBackupError("AI_BACKUP_TRUNCATED", `${providerName} stopped before finishing a sentence.`);
    }
    if (!text) throw createBackupError("AI_BACKUP_EMPTY_RESPONSE", `${providerName} returned an empty response.`);

    let value = text;
    if (kind === "json") {
      try {
        value = JSON.parse(stripJsonFences(text));
      } catch {
        throw createBackupError("AI_BACKUP_INVALID_JSON", `${providerName} returned malformed JSON output.`);
      }
    }
    return {
      value,
      totalTokens: Number(payload?.usage?.total_tokens) || 0,
      // With a fallback list, the model that actually answered.
      ...(typeof payload?.model === "string" && payload.model ? { model: payload.model } : {}),
    };
  }

  return {
    name: providerName,
    kind: "backup",
    isConfigured: Boolean(trimmedKey),
    model: primaryModel,
    models,
    attemptTimeoutMs,
    complete,
    async generateText(options) {
      return (await complete({ ...options, kind: "text" })).value;
    },
    async generateJson(options) {
      return (await complete({ ...options, kind: "json" })).value;
    },
  };
}
