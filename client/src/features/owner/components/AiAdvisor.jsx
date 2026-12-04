import { useState, useEffect, useCallback, useRef } from 'react'
import PropTypes from 'prop-types'
import { TwinOrbit } from '../../../shared/components/TwinOrbit.jsx'
import {
  postAiBriefing,
  postAiForecast,
  postAiQna,
} from '../../../shared/api/aiApi.js'
import { formatPhp, formatPct } from '../utils/analyticsFormatters.js'

const STARTER_PROMPTS = [
  'Why did gross margin change in this period?',
  'Which menu items should we promote right now?',
  'How are cancellations and kitchen prep times trending?',
]

const MAX_QUESTION_LEN = 500
// Matches the server's history bound (4 questions and their answers).
const MAX_HISTORY_MESSAGES = 8

/** Badge text for where an AI answer came from. */
function sourceLabel(meta) {
  if (meta?.source === 'gemini') return 'Gemini Live'
  if (meta?.source === 'backup') return 'Backup AI'
  return 'Fallback Mode'
}

/** Plain-language reason shown when an answer came from the fallback. */
function describeFallbackReason(reason) {
  const code = String(reason || '')
  if (!code) return ''
  if (code === 'AI_NOT_CONFIGURED') return 'No AI provider is set up on the server, so this summary comes straight from your verified data.'
  if (code.endsWith('_RATE_LIMITED') || code === 'AI_PROVIDERS_COOLING_DOWN') return 'The AI provider hit its usage limit, so this summary comes straight from your verified data. Try again in a minute.'
  if (code.endsWith('_TIMEOUT') || code === 'AI_DEADLINE_EXCEEDED') return 'The AI took too long to respond, so this summary comes straight from your verified data.'
  if (code === 'AI_BUSY') return 'Many people are asking right now, so this summary comes straight from your verified data.'
  if (code === 'AI_DAILY_BUDGET_EXHAUSTED') return "Today's AI budget is used up, so this summary comes straight from your verified data."
  if (code === 'AI_UNSAFE_OUTPUT') return 'The AI answer failed a wording check, so this summary comes straight from your verified data.'
  return 'The AI service was unavailable, so this summary comes straight from your verified data.'
}

export function AiAdvisor({
  filter,
  refreshNonce = 0,
  onSwitchToPreview,
  onLoadingChange,
}) {
  const [briefing, setBriefing] = useState(null)
  const [forecast, setForecast] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [localRetryCount, setLocalRetryCount] = useState(0)

  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState([])
  const [qnaLoading, setQnaLoading] = useState(false)
  const [qnaError, setQnaError] = useState(null)
  const threadRef = useRef(null)
  const qnaAbortRef = useRef(null)

  // Answers describe one filter, so a new date range or filter starts a new
  // conversation instead of mixing old answers into the next question.
  const filterKey = [
    filter.from,
    filter.to,
    Boolean(filter.compare),
    filter.categoryId,
    filter.paymentMethod,
    filter.sourceMode,
  ].join('|')
  const [threadFilterKey, setThreadFilterKey] = useState(filterKey)
  if (threadFilterKey !== filterKey) {
    setThreadFilterKey(filterKey)
    setMessages([])
    setQnaError(null)
  }
  // Abort a question still in flight when the filter changes or on unmount.
  useEffect(() => () => qnaAbortRef.current?.abort(), [filterKey])

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, qnaLoading])

  const buildPayload = useCallback(
    (extra = {}) => ({
      from: filter.from,
      to: filter.to,
      tz: 'Asia/Manila',
      compare: Boolean(filter.compare),
      categoryId: filter.categoryId,
      paymentMethod: filter.paymentMethod,
      sourceMode: filter.sourceMode,
      ...extra,
    }),
    [filter],
  )

  const fetchInsights = useCallback(
    async (signal, forceRefresh = false) => {
      setLoading(true)
      onLoadingChange?.(true)
      setError(null)

      try {
        const payload = buildPayload({ forceRefresh })
        const [briefingRes, forecastRes] = await Promise.all([
          postAiBriefing(payload, { signal }),
          postAiForecast({ ...payload, horizonDays: 7 }, { signal }),
        ])
        if (signal.aborted) return
        setBriefing(briefingRes)
        setForecast(forecastRes)
      } catch (err) {
        if (err.name === 'AbortError' || signal.aborted) return
        const status = err.status || err.statusCode
        if (status === 401 || status === 403) {
          setError({
            type: 'auth',
            message: 'Admin authentication required to access AI Advisor.',
          })
        } else if (status === 501 || status === 404) {
          setError({
            type: 'not-ready',
            message:
              "We couldn't reach your sales data for the AI Advisor. Check that the server is running, then try again.",
          })
        } else {
          setError({
            type: 'server',
            message: err.message || 'Failed to load AI insights.',
          })
        }
      } finally {
        if (!signal.aborted) {
          setLoading(false)
          onLoadingChange?.(false)
        }
      }
    },
    [buildPayload, onLoadingChange],
  )

  useEffect(() => {
    const ac = new AbortController()
    const isManualRefresh = refreshNonce > 0 || localRetryCount > 0
    // oxlint-disable-next-line react/set-state-in-effect -- async fetch is the standard pattern
    fetchInsights(ac.signal, isManualRefresh)
    return () => ac.abort()
  }, [fetchInsights, refreshNonce, localRetryCount])

  const handleAsk = async (promptText) => {
    const fromInput = promptText === undefined
    const trimmed = (promptText ?? question).trim()
    if (!trimmed || qnaLoading) return
    if (trimmed.length > MAX_QUESTION_LEN) {
      setQnaError(`Question must be at most ${MAX_QUESTION_LEN} characters.`)
      return
    }

    setQnaError(null)
    setQnaLoading(true)
    const history = messages
      .slice(-MAX_HISTORY_MESSAGES)
      .map(({ role, content }) => ({ role, content }))
    const userMsg = { role: 'user', content: trimmed }
    setMessages((prev) => [...prev, userMsg])
    if (fromInput) setQuestion('')

    const ac = new AbortController()
    qnaAbortRef.current = ac
    try {
      const res = await postAiQna(
        buildPayload({ question: trimmed, history }),
        { signal: ac.signal },
      )
      if (ac.signal.aborted) return
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.answer,
          meta: res.meta || { source: 'fallback' },
        },
      ])
    } catch (err) {
      if (err.name === 'AbortError' || ac.signal.aborted) return
      // An unanswered question must not be sent as history; hand it back so
      // the owner can retry without retyping.
      setMessages((prev) => prev.filter((msg) => msg !== userMsg))
      if (fromInput) setQuestion(trimmed)
      setQnaError(err.message || 'Unable to answer question right now.')
    } finally {
      if (qnaAbortRef.current === ac) {
        qnaAbortRef.current = null
        setQnaLoading(false)
      }
    }
  }

  const handleClearChat = () => {
    qnaAbortRef.current?.abort()
    qnaAbortRef.current = null
    setQnaLoading(false)
    setMessages([])
    setQnaError(null)
  }

  const showChat = !error || error.type === 'server'

  return (
    <div className="ai-advisor">
      {loading ? (
        <InsightsSkeleton />
      ) : error ? (
        <div className="dashboard-error-state">
          <div className="mgmt-error">{error.message}</div>
          <div className="dashboard-error-actions">
            {error.type !== 'auth' && (
              <button
                type="button"
                className="action-pill"
                onClick={() => setLocalRetryCount((c) => c + 1)}
              >
                Try again
              </button>
            )}
            {error.type === 'not-ready' && onSwitchToPreview && (
              <button
                type="button"
                className="action-pill action-pill--solid"
                onClick={onSwitchToPreview}
              >
                Show sample data
              </button>
            )}
          </div>
        </div>
      ) : (
        <Insights briefing={briefing} forecast={forecast} />
      )}

      {showChat && (
        <section className="ai-card">
          <div className="ai-card-header ai-chat-header">
            <div>
              <span className="editorial-eyebrow">Owner Q&amp;A &bull; Bounded Context</span>
              <h3>Ask MESA AI</h3>
            </div>
            {messages.length > 0 && (
              <button type="button" className="action-pill" onClick={handleClearChat}>
                Clear chat
              </button>
            )}
          </div>

          <div className="ai-starter-chips">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="action-pill"
                disabled={qnaLoading}
                onClick={() => handleAsk(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>

          {(messages.length > 0 || qnaLoading) && (
            <div className="ai-chat-thread" ref={threadRef} aria-live="polite">
              {messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`ai-chat-msg ${msg.role === 'user' ? 'ai-chat-msg--user' : 'ai-chat-msg--assistant'}`}
                >
                  <span className="ai-chat-role">
                    {msg.role === 'user'
                      ? 'Owner'
                      : msg.meta?.source === 'builtin'
                        ? 'MESA AI'
                        : `MESA AI · ${sourceLabel(msg.meta)}`}
                  </span>
                  <p>{msg.content}</p>
                  {msg.role === 'assistant' && msg.meta?.source === 'fallback' && msg.meta?.fallbackReason && (
                    <span className="ai-chat-note">{describeFallbackReason(msg.meta.fallbackReason)}</span>
                  )}
                </div>
              ))}
              {qnaLoading && (
                <div className="ai-chat-msg ai-chat-msg--assistant">
                  <span className="ai-chat-role">MESA AI</span>
                  <p className="ai-chat-pending">Thinking…</p>
                </div>
              )}
            </div>
          )}

          {qnaError && <div className="mgmt-error">{qnaError}</div>}

          <form
            className="ai-chat-form"
            onSubmit={(e) => {
              e.preventDefault()
              handleAsk()
            }}
          >
            <input
              type="text"
              className="ai-chat-input"
              value={question}
              maxLength={MAX_QUESTION_LEN}
              aria-label="Ask the AI advisor a question"
              placeholder="Ask about gross profit, peak hours, kitchen times, payments, or menu items..."
              onChange={(e) => setQuestion(e.target.value)}
              disabled={qnaLoading}
            />
            <button
              type="submit"
              className="action-pill action-pill--solid"
              disabled={qnaLoading || !question.trim()}
            >
              {qnaLoading ? 'Thinking...' : 'Ask AI'}
            </button>
          </form>
        </section>
      )}
    </div>
  )
}

function InsightsSkeleton() {
  return (
    <div className="dashboard-skeleton">
      <div className="loading-orbit-row"><TwinOrbit size="1.15rem" label="Loading AI advisor" /></div>
      <div className="kpi-grid">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="kpi-cell">
            <div className="skeleton-block skeleton-block--sm" />
            <div className="skeleton-block skeleton-block--lg" />
          </div>
        ))}
      </div>
      <div className="skeleton-block skeleton-block--chart" />
    </div>
  )
}

function Insights({ briefing, forecast }) {
  const kpis = briefing?.facts?.kpis
  const forecastFacts = forecast?.facts?.forecast
  const isLive = briefing?.meta?.source && briefing.meta.source !== 'fallback'

  return (
    <>
      {/* ── Verified Metrics Strip ── */}
      <div className="ai-section-head">
        <div>
          <span className="editorial-eyebrow">Verified Backend Metrics</span>
          <h2 className="ai-section-title">Executive Snapshot</h2>
        </div>
        <span
          className={`ai-badge ${isLive ? 'ai-badge--live' : ''}`}
          title={
            briefing?.meta?.fallbackReason
              ? describeFallbackReason(briefing.meta.fallbackReason)
              : briefing?.meta?.model
                ? `Model: ${briefing.meta.model}`
                : undefined
          }
        >
          {sourceLabel(briefing?.meta)}
        </span>
      </div>

      {kpis && (
        <div className="kpi-grid">
          <div className="kpi-cell">
            <span className="kpi-label">Gross Sales</span>
            <strong className="kpi-value">{formatPhp(kpis.grossSales)}</strong>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Gross Profit</span>
            <strong className="kpi-value">{formatPhp(kpis.grossProfit)}</strong>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Gross Margin</span>
            <strong className="kpi-value">{formatPct(kpis.grossMarginPct)}</strong>
          </div>
          <div className="kpi-cell">
            <span className="kpi-label">Paid Orders</span>
            <strong className="kpi-value">{kpis.paidOrdersCount}</strong>
          </div>
        </div>
      )}

      {/* ── Briefing + Forecast Grid ── */}
      <div className="ai-grid">
        <section className="ai-card">
          <div className="ai-card-header">
            <span className="editorial-eyebrow">AI Interpretation</span>
            <h3>Daily Briefing &amp; Alerts</h3>
          </div>
          <p className="ai-summary-text">{briefing?.interpretation?.summary}</p>

          {briefing?.interpretation?.alerts?.length > 0 && (
            <div className="ai-list-block">
              <span className="ai-list-label">Alerts</span>
              <ul className="ai-list">
                {briefing.interpretation.alerts.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {briefing?.interpretation?.watchItems?.length > 0 && (
            <div className="ai-list-block">
              <span className="ai-list-label">Watch Items</span>
              <ul className="ai-list">
                {briefing.interpretation.watchItems.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="ai-card">
          <div className="ai-card-header">
            <span className="editorial-eyebrow">
              {forecastFacts?.horizonDays || 7}-Day Baseline &amp; AI Advice (Read-Only)
            </span>
            <h3>Forecast &amp; Recommendations</h3>
          </div>

          {forecastFacts && (
            <div className="ai-forecast-strip">
              <div>
                <span className="kpi-label">Expected Orders</span>
                <strong>{forecastFacts.expectedOrders}</strong>
              </div>
              <div>
                <span className="kpi-label">Projected Sales</span>
                <strong>{formatPhp(forecastFacts.expectedGrossSales)}</strong>
              </div>
              <div>
                <span className="kpi-label">Projected Gross Profit</span>
                <strong>{formatPhp(forecastFacts.expectedGrossProfit)}</strong>
              </div>
            </div>
          )}

          <p className="ai-summary-text">{forecast?.interpretation?.outlookSummary}</p>
          {forecast?.interpretation?.peakHourAdvice && (
            <p className="ai-muted-note">{forecast.interpretation.peakHourAdvice}</p>
          )}

          {forecast?.interpretation?.recommendations?.length > 0 && (
            <div className="ai-list-block">
              <span className="ai-list-label">Recommended Actions</span>
              <ul className="ai-list">
                {forecast.interpretation.recommendations.map((rec, idx) => (
                  <li key={idx}>{rec}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </>
  )
}

const metaShape = PropTypes.shape({
  source: PropTypes.string,
  fallbackReason: PropTypes.string,
  model: PropTypes.string,
})

Insights.propTypes = {
  briefing: PropTypes.shape({
    facts: PropTypes.object,
    interpretation: PropTypes.object,
    meta: metaShape,
  }),
  forecast: PropTypes.shape({
    facts: PropTypes.object,
    interpretation: PropTypes.object,
    meta: metaShape,
  }),
}

AiAdvisor.propTypes = {
  filter: PropTypes.shape({
    from: PropTypes.string.isRequired,
    to: PropTypes.string.isRequired,
    compare: PropTypes.bool,
    categoryId: PropTypes.string,
    paymentMethod: PropTypes.string,
    sourceMode: PropTypes.string.isRequired,
  }).isRequired,
  refreshNonce: PropTypes.number,
  onSwitchToPreview: PropTypes.func,
  onLoadingChange: PropTypes.func,
}
