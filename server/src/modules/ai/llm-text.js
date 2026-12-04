/**
 * Text helpers shared by every LLM provider client and the AI service.
 */

/**
 * Strip optional Markdown code fences (e.g. ```json ... ```) around JSON text.
 * @param {string} raw
 * @returns {string}
 */
export function stripJsonFences(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

/**
 * Cut a reply that hit the output-token limit back to its last complete
 * sentence, so the owner never sees an answer that stops mid-word.
 * Returns "" when no complete sentence is left.
 * @param {string} text
 */
export function trimToLastSentence(text) {
  if (typeof text !== "string") return "";
  const trimmed = text.trim();
  // A sentence ends with . ! ? (optionally followed by a closing quote or
  // bracket) and then whitespace or the end of the text. Decimal points such as
  // "61.93" are not followed by whitespace, so they never match.
  const re = /[.!?]["')\]]?(?=\s|$)/g;
  let lastEnd = -1;
  let match;
  while ((match = re.exec(trimmed)) !== null) {
    lastEnd = match.index + match[0].length;
  }
  return lastEnd > 0 ? trimmed.slice(0, lastEnd).trim() : "";
}

/**
 * Turn light Markdown that models emit despite "plain text" instructions into
 * readable plain text: bullets become "•", emphasis and headings are removed.
 * Line breaks are kept; the client renders them with `white-space: pre-wrap`.
 * @param {string} text
 */
export function toPlainText(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/\r\n/g, "\n")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^(\s*)[-*+]\s+/gm, "$1• ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Parse a provider's retry hint into milliseconds.
 * Accepts a Retry-After header ("30" seconds or an HTTP date) or a Google
 * RetryInfo duration ("41s", "1.5s").
 * @param {string | null | undefined} value
 * @returns {number | null}
 */
export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  const seconds = /^(\d+(?:\.\d+)?)s?$/i.exec(text);
  if (seconds) return Math.round(Number(seconds[1]) * 1000);
  const date = Date.parse(text);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return null;
}
