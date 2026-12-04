import { env } from "../../config/server-config.js";
import { createGeminiClient } from "./gemini.client.js";
import { createLlmRouter } from "./llm.router.js";
import {
  DEFAULT_BACKUP_BASE_URL,
  DEFAULT_BACKUP_MODEL,
  createOpenAiCompatibleClient,
} from "./openai-compatible.client.js";

/**
 * Build the provider chain from server settings. Order matters: the main
 * Gemini model first, then the backup API (a different vendor, so a Gemini-wide
 * outage or quota does not take both down), then the second Gemini model.
 */
export function buildDefaultProviders(config = env) {
  const providers = [createGeminiClient({ apiKey: config.GEMINI_API_KEY, model: config.GEMINI_MODEL })];

  if (config.AI_BACKUP_API_KEY && String(config.AI_BACKUP_API_KEY).trim()) {
    providers.push(
      createOpenAiCompatibleClient({
        apiKey: config.AI_BACKUP_API_KEY,
        baseUrl: config.AI_BACKUP_BASE_URL || DEFAULT_BACKUP_BASE_URL,
        model: config.AI_BACKUP_MODEL || DEFAULT_BACKUP_MODEL,
        ...(config.AI_BACKUP_TIMEOUT_MS ? { attemptTimeoutMs: config.AI_BACKUP_TIMEOUT_MS } : {}),
      })
    );
  }

  const fallbackModel = String(config.GEMINI_FALLBACK_MODEL || "").trim();
  if (fallbackModel && fallbackModel.toLowerCase() !== "none" && fallbackModel !== config.GEMINI_MODEL) {
    providers.push(
      createGeminiClient({ apiKey: config.GEMINI_API_KEY, model: fallbackModel, name: "gemini-fallback" })
    );
  }

  return providers;
}

export const llmRouter = createLlmRouter({
  providers: buildDefaultProviders(),
  maxConcurrency: env.AI_MAX_CONCURRENCY,
  attemptTimeoutMs: env.AI_REQUEST_TIMEOUT_MS,
  dailyTokenBudget: env.AI_DAILY_TOKEN_BUDGET,
});
