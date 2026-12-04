import { parseRetryAfterMs, stripJsonFences, trimToLastSentence } from "./llm-text.js";

export const DEFAULT_BACKUP_BASE_URL = "https://api.groq.com/openai/v1";
export const DEFAULT_BACKUP_MODEL = "llama-3.3-70b-versatile";
const DEFAULT_TIMEOUT_MS = 25000;

function createBackupError(code, message, statusCode = 502, extra = {}) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  Object.assign(error, extra);
  return error;
}

/** Short provider label from the base URL, e.g. "groq" or "openrouter". */
export function providerNameFromBaseUrl(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname.replace(/^api\./, "");
    return host.split(".")[0] || "backup";
  } catch {
    return "backup";
  }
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
 * (Groq, OpenRouter, OpenAI, Together, Mistral, a local Ollama, ...).
 * It has the same `complete` contract as the Gemini client so the router can
 * swap between them.
 */
export function createOpenAiCompatibleClient({
  apiKey,
  baseUrl = DEFAULT_BACKUP_BASE_URL,
  model = DEFAULT_BACKUP_MODEL,
  name,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn = fetch,
} = {}) {
  const trimmedKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const resolvedBase = String(baseUrl || DEFAULT_BACKUP_BASE_URL).trim().replace(/\/+$/, "");
  const resolvedModel = typeof model === "string" && model.trim() ? model.trim() : DEFAULT_BACKUP_MODEL;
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
      model: resolvedModel,
      messages: toChatMessages(systemInstruction, contents),
      temperature,
      max_tokens: maxOutputTokens,
      ...(kind === "json" ? { response_format: { type: "json_object" } } : {}),
    };

    let payload;
    try {
      const response = await fetchFn(`${resolvedBase}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${trimmedKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(effectiveTimeoutMs),
      });
      if (!response.ok) {
        let detail = "";
        try {
          const errPayload = await response.json();
          detail = errPayload?.error?.message || "";
        } catch {
          // Ignore non-JSON error body
        }
        throw createBackupError(
          response.status === 429 ? "AI_BACKUP_RATE_LIMITED" : "AI_BACKUP_API_ERROR",
          detail ? `${providerName} API error (${response.status}): ${detail}` : `${providerName} API returned status ${response.status}.`,
          response.status === 429 ? 429 : 502,
          { upstreamStatus: response.status, retryAfterMs: parseRetryAfterMs(response.headers?.get?.("retry-after")) }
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
    return { value, totalTokens: Number(payload?.usage?.total_tokens) || 0 };
  }

  return {
    name: providerName,
    kind: "backup",
    isConfigured: Boolean(trimmedKey),
    model: resolvedModel,
    complete,
    async generateText(options) {
      return (await complete({ ...options, kind: "text" })).value;
    },
    async generateJson(options) {
      return (await complete({ ...options, kind: "json" })).value;
    },
  };
}
