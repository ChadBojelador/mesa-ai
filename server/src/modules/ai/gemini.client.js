import dns from "node:dns";
import { env } from "../../config/server-config.js";
import { parseRetryAfterMs, stripJsonFences, trimToLastSentence } from "./llm-text.js";

export { stripJsonFences } from "./llm-text.js";

dns.setDefaultResultOrder("ipv4first");

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_TIMEOUT_MS = 25000;

/**
 * Create a structured error for Gemini client failures so callers can
 * distinguish configuration, timeout, rate-limit, and parse errors.
 */
function createGeminiError(code, message, statusCode = 502, extra = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  Object.assign(error, extra);
  return error;
}

/**
 * Only the Flash models accept a zero thinking budget. 2.5 Pro rejects it
 * (its minimum is 128), so sending it there would fail every request.
 */
export function supportsZeroThinkingBudget(model) {
  return /^gemini-2\.5-flash/i.test(String(model || ""));
}

/**
 * Keep thinking to a minimum on Flash models: these answers explain numbers
 * the server already computed, and thinking tokens count against
 * maxOutputTokens (Gemini 3.5 Flash with default thinking was cut off
 * mid-sentence in testing). 2.5 Flash uses a zero budget; Gemini 3+ Flash and
 * Flash-Lite use the "minimal" level. Pro models and "-latest" aliases get
 * the model default because they reject these settings.
 */
export function thinkingConfigFor(model) {
  const name = String(model || "").toLowerCase();
  if (supportsZeroThinkingBudget(name)) return { thinkingBudget: 0 };
  if (/^gemini-[3-9][\d.]*-flash/.test(name)) return { thinkingLevel: "minimal" };
  return null;
}

/**
 * Extract concatenated text parts from a Gemini generateContent response.
 * @param {object} payload
 * @returns {string}
 */
export function extractGeminiText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => (part?.thought ? "" : typeof part?.text === "string" ? part.text : ""))
    .join("")
    .trim();
}

/** Read the RetryInfo delay Google attaches to 429 responses, if any. */
function retryDelayFromErrorPayload(errPayload) {
  const details = errPayload?.error?.details;
  if (!Array.isArray(details)) return null;
  for (const detail of details) {
    if (typeof detail?.retryDelay === "string") return parseRetryAfterMs(detail.retryDelay);
  }
  return null;
}

/**
 * Normalize an array of conversation turns or a single user prompt into
 * Gemini REST API `contents` format.
 * @param {string | Array<{ role: string, content?: string, parts?: Array }>} input
 */
function normalizeContents(input) {
  if (typeof input === "string") {
    return [{ role: "user", parts: [{ text: input }] }];
  }
  if (!Array.isArray(input) || input.length === 0) {
    throw createGeminiError(
      "GEMINI_INVALID_INPUT",
      "Gemini contents must be a non-empty string or message array.",
      400
    );
  }
  return input.map((turn) => {
    if (Array.isArray(turn.parts)) {
      return { role: turn.role === "assistant" ? "model" : turn.role, parts: turn.parts };
    }
    return {
      role: turn.role === "assistant" || turn.role === "model" ? "model" : "user",
      parts: [{ text: String(turn.content ?? "") }],
    };
  });
}

/**
 * Create a thin Gemini REST API client with timeout and JSON parsing support.
 */
export function createGeminiClient({
  apiKey = env.GEMINI_API_KEY,
  model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn = fetch,
  name = "gemini",
} = {}) {
  const trimmedKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const resolvedModel =
    typeof model === "string" && model.trim()
      ? model.trim()
      : DEFAULT_GEMINI_MODEL;
  // Cleared for this client if the model rejects the thinking setting.
  let thinkingConfig = thinkingConfigFor(resolvedModel);

  async function callGenerateContent(options) {
    try {
      return await requestGenerateContent(options);
    } catch (error) {
      // Supported thinking settings vary by model and change over time. If the
      // model rejects ours, drop it for this client and retry once.
      if (thinkingConfig && error?.upstreamStatus === 400 && /thinking/i.test(error.message)) {
        console.warn(`[ai] ${resolvedModel} rejected thinkingConfig; retrying without it.`);
        thinkingConfig = null;
        return requestGenerateContent(options);
      }
      throw error;
    }
  }

  async function requestGenerateContent({
    systemInstruction,
    contents,
    temperature = 0.3,
    maxOutputTokens = 1024,
    responseMimeType,
    timeoutMs: callTimeoutMs,
  }) {
    if (!trimmedKey) {
      throw createGeminiError(
        "GEMINI_NOT_CONFIGURED",
        "GEMINI_API_KEY is not configured on the server.",
        503
      );
    }

    const effectiveTimeoutMs = callTimeoutMs ?? timeoutMs;
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(resolvedModel)}:generateContent`;
    const body = {
      contents: normalizeContents(contents),
      generationConfig: {
        temperature,
        maxOutputTokens,
        ...(thinkingConfig ? { thinkingConfig } : {}),
        ...(responseMimeType ? { responseMimeType } : {}),
      },
      ...(systemInstruction
        ? {
            systemInstruction: {
              parts: [{ text: String(systemInstruction) }],
            },
          }
        : {}),
    };

    let response;
    let payload;
    try {
      response = await fetchFn(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": trimmedKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });

      if (!response.ok) {
        let detail = "";
        let retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"));
        try {
          const errPayload = await response.json();
          detail = errPayload?.error?.message || "";
          retryAfterMs = retryDelayFromErrorPayload(errPayload) ?? retryAfterMs;
        } catch {
          // Ignore non-JSON error body
        }
        const code =
          response.status === 429 ? "GEMINI_RATE_LIMITED" : "GEMINI_API_ERROR";
        throw createGeminiError(
          code,
          detail
            ? `Gemini API error (${response.status}): ${detail}`
            : `Gemini API returned status ${response.status}.`,
          response.status === 429 ? 429 : 502,
          { upstreamStatus: response.status, retryAfterMs }
        );
      }

      payload = await response.json();
    } catch (error) {
      if (error?.code?.startsWith?.("GEMINI_")) throw error;
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw createGeminiError(
          "GEMINI_TIMEOUT",
          `Gemini request timed out after ${effectiveTimeoutMs}ms.`,
          504
        );
      }
      throw createGeminiError(
        "GEMINI_NETWORK_ERROR",
        error?.message || "Failed to reach Gemini API.",
        502
      );
    }

    let text = extractGeminiText(payload);
    const finishReason = payload?.candidates?.[0]?.finishReason;
    if (finishReason === "MAX_TOKENS") {
      if (responseMimeType === "application/json") {
        throw createGeminiError("GEMINI_TRUNCATED", "Gemini stopped before finishing the JSON output.", 502);
      }
      text = trimToLastSentence(text);
      if (!text) {
        throw createGeminiError("GEMINI_TRUNCATED", "Gemini stopped before finishing a sentence.", 502);
      }
    }
    if (!text) {
      throw createGeminiError(
        "GEMINI_EMPTY_RESPONSE",
        payload?.promptFeedback?.blockReason
          ? `Gemini blocked the prompt (${payload.promptFeedback.blockReason}).`
          : "Gemini returned an empty response.",
        502
      );
    }

    return { text, totalTokens: Number(payload?.usageMetadata?.totalTokenCount) || 0 };
  }

  function parseJson(rawText) {
    try {
      return JSON.parse(stripJsonFences(rawText));
    } catch {
      throw createGeminiError(
        "GEMINI_INVALID_JSON",
        "Gemini returned malformed JSON output.",
        502
      );
    }
  }

  return {
    name,
    kind: "gemini",
    isConfigured: Boolean(trimmedKey),
    model: resolvedModel,

    /**
     * Provider-neutral call used by the LLM router.
     * @returns {Promise<{ value: any, totalTokens: number }>}
     */
    async complete({ kind = "text", ...options }) {
      const result = await callGenerateContent({
        ...options,
        ...(kind === "json" ? { responseMimeType: "application/json" } : {}),
      });
      return {
        value: kind === "json" ? parseJson(result.text) : result.text,
        totalTokens: result.totalTokens,
      };
    },

    async generateText(options) {
      return (await callGenerateContent(options)).text;
    },

    async generateJson(options) {
      const result = await callGenerateContent({
        ...options,
        responseMimeType: "application/json",
      });
      return parseJson(result.text);
    },
  };
}
