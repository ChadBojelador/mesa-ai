import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { cancelTrackedOrder, getTrackedOrder } from '../../../shared/api/customerApi.js'
import { QrCodeSvg } from '../../../shared/components/QrCodeSvg.jsx'
import {
  describeStatus,
  estimateWaitMinutes,
  formatPeso,
  stepIndex,
  TERMINAL_STATUSES,
  TRACKING_STEPS,
} from '../orderStatus.js'
import { subscribeToOrderTracking } from '../trackingRealtime.js'

// Poll every 5s without realtime. While the live channel is up, a slow safety
// poll covers any missed broadcast.
const POLL_MS = 5000
const LIVE_SAFETY_POLL_MS = 30000
// After a 429, wait before asking again instead of adding to the limit.
const RATE_LIMITED_POLL_MS = 30000

function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

// Shows the order QR for the cashier, then live status until the order is served.
export function OrderTracker({ tableLabel, orderRef, trackingToken, onBackToMenu, onStartNewOrder }) {
  const [order, setOrder] = useState(null)
  const [error, setError] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const [cancelStep, setCancelStep] = useState('idle') // idle | confirming | sending
  const [cancelError, setCancelError] = useState('')

  const [liveStatus, setLiveStatus] = useState('polling')
  const liveRef = useRef(false)
  const pollNowRef = useRef(() => {})

  const isTerminal = order ? TERMINAL_STATUSES.has(order.orderStatus) : false
  const realtimeTopic = order?.realtimeTopic || null

  useEffect(() => {
    let cancelled = false
    let timer = null
    let stopped = false

    async function poll() {
      window.clearTimeout(timer)
      if (stopped) return
      let rateLimited = false
      try {
        const next = await getTrackedOrder(orderRef, trackingToken)
        if (cancelled) return
        setOrder(next)
        setError(null)
        if (TERMINAL_STATUSES.has(next.orderStatus)) {
          stopped = true
          return
        }
      } catch (err) {
        if (cancelled) return
        rateLimited = err.status === 429
        setError(err)
        if (err.status === 403 || err.status === 404) {
          stopped = true
          return
        }
      }
      const base = rateLimited ? RATE_LIMITED_POLL_MS : liveRef.current ? LIVE_SAFETY_POLL_MS : POLL_MS
      timer = window.setTimeout(poll, document.hidden ? base * 3 : base)
    }

    pollNowRef.current = () => {
      if (!cancelled) poll()
    }
    poll()
    function handleVisible() {
      if (!document.hidden && !cancelled) poll()
    }
    document.addEventListener('visibilitychange', handleVisible)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      pollNowRef.current = () => {}
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [orderRef, trackingToken])

  // Live updates: a status broadcast triggers an immediate refetch. Without
  // realtime config, or if the channel drops, the 5s polling above carries on.
  useEffect(() => {
    if (!realtimeTopic || isTerminal) return undefined
    const unsubscribe = subscribeToOrderTracking(realtimeTopic, {
      onChange: () => pollNowRef.current(),
      onStatus: (nextStatus) => {
        const wasLive = liveRef.current
        liveRef.current = nextStatus === 'live'
        setLiveStatus(nextStatus)
        // Catch anything that changed while connecting, and speed polling
        // back up straight away when the channel drops.
        if (liveRef.current !== wasLive) pollNowRef.current()
      },
    })
    if (!unsubscribe) return undefined
    return () => {
      unsubscribe()
      liveRef.current = false
      setLiveStatus('polling')
    }
  }, [realtimeTopic, isTerminal])

  // Tick once a second for the payment countdown and wait estimate.
  useEffect(() => {
    if (isTerminal) return undefined
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [isTerminal])

  async function handleCancel() {
    setCancelError('')
    setCancelStep('sending')
    try {
      const result = await cancelTrackedOrder(orderRef, trackingToken)
      setOrder((current) => (current ? { ...current, orderStatus: result.orderStatus, cancelledAt: result.cancelledAt } : current))
      setCancelStep('idle')
    } catch (err) {
      // Most likely the cashier took payment or the order expired meanwhile.
      setCancelError(err.status === 409 ? 'This order can no longer be cancelled.' : err.message)
      setCancelStep('idle')
      pollNowRef.current()
    }
  }

  if (!order && error && (error.status === 403 || error.status === 404)) {
    return (
      <main className="cx-shell cx-center">
        <p className="cx-script">MESA</p>
        <h1 className="cx-title">Order not found</h1>
        <p className="cx-muted cx-narrow">We could not find {orderRef} on this phone. You can start a new order.</p>
        <button type="button" className="primary-button" onClick={onStartNewOrder}>
          Back to menu
        </button>
      </main>
    )
  }

  if (!order) {
    return (
      <main className="cx-shell cx-center" aria-live="polite">
        <p className="cx-script">MESA</p>
        <p className="cx-eyebrow">{error ? error.message : 'Loading your order'}</p>
      </main>
    )
  }

  const status = describeStatus(order)
  const currentStep = stepIndex(order.orderStatus)
  const isPending = order.orderStatus === 'pending'
  const expiresIn = order.expiresAt ? new Date(order.expiresAt).getTime() - now : null
  const waitMinutes = estimateWaitMinutes(order, now)
  const isFailed = order.orderStatus === 'cancelled' || order.orderStatus === 'expired'

  return (
    <main className="cx-shell cx-order">
      <header className="cx-order-head">
        <p className="cx-script">MESA</p>
        <p className="cx-eyebrow">
          {order.table?.label || tableLabel} · {order.paymentStatus === 'paid' ? 'Paid' : 'Unpaid'}
        </p>
        <h1 className="cx-title">{status.title}</h1>
        <p className="cx-muted cx-narrow">{status.body}</p>
      </header>

      {isPending && (
        <section className="cx-qr-card" aria-label="Order QR code">
          <QrCodeSvg value={order.orderRef} label={`Order QR code for ${order.orderRef}`} className="cx-qr" />
          <p className="cx-eyebrow">Order reference</p>
          <p className="cx-ref">{order.orderRef}</p>
          <p className="cx-total-value">{formatPeso(order.total)}</p>
          {expiresIn !== null && (
            <p className="cx-fine" aria-live="off">
              {expiresIn > 0
                ? `Please pay within ${formatCountdown(expiresIn)} or the order is released.`
                : 'Payment time is up. Checking with the restaurant…'}
            </p>
          )}
          {cancelStep === 'idle' ? (
            <button type="button" className="cx-cancel-link" onClick={() => setCancelStep('confirming')}>
              Cancel this order
            </button>
          ) : (
            <div className="cx-cancel" role="group" aria-labelledby="cx-cancel-title">
              <p id="cx-cancel-title" className="cx-cancel-title">Cancel this order? You have not paid yet, so nothing is charged.</p>
              <div className="cx-cancel-actions">
                <button type="button" className="cx-cancel-confirm" onClick={handleCancel} disabled={cancelStep === 'sending'}>
                  {cancelStep === 'sending' ? 'Cancelling…' : 'Yes, cancel'}
                </button>
                <button type="button" className="secondary-button" onClick={() => setCancelStep('idle')} disabled={cancelStep === 'sending'} autoFocus>
                  Keep order
                </button>
              </div>
            </div>
          )}
          {cancelError && <p className="cx-fine" role="alert">{cancelError}</p>}
        </section>
      )}

      {!isFailed && (
        <section className="cx-track" aria-label="Order progress">
          <ol className="cx-steps">
            {TRACKING_STEPS.map((step, index) => (
              <li
                key={step.key}
                className={index < currentStep ? 'is-done' : index === currentStep ? 'is-current' : ''}
                aria-current={index === currentStep ? 'step' : undefined}
              >
                <span className="cx-step-dot" aria-hidden="true" />
                <span className="cx-step-label">{step.label}</span>
              </li>
            ))}
          </ol>
          {waitMinutes !== null && (
            <p className="cx-wait">
              Estimated wait <strong>about {waitMinutes} min</strong>
            </p>
          )}
          {!isPending && <p className="cx-ref-small">{order.orderRef}</p>}
          {!isTerminal && (
            <p className="cx-fine" data-live={liveStatus}>
              {liveStatus === 'live' ? 'Live updates on' : 'Checking for updates every few seconds'}
            </p>
          )}
        </section>
      )}

      <section className="cx-receipt" aria-label="Order summary">
        <p className="cx-eyebrow">Summary</p>
        <ul>
          {order.items.map((item, index) => (
            <li key={`${item.name}-${index}`}>
              <span>
                {item.quantity} × {item.name}
                {item.notes && <em className="cx-receipt-note">{item.notes}</em>}
              </span>
              <span>{formatPeso(item.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <div className="cx-total">
          <span className="cx-eyebrow">Total</span>
          <span className="cx-total-value">{formatPeso(order.total)}</span>
        </div>
      </section>

      {error && <p className="cx-fine">Live updates paused: {error.message} Retrying…</p>}

      <div className="cx-order-actions">
        {isTerminal ? (
          <button type="button" className="primary-button" onClick={onStartNewOrder}>
            Start a new order
          </button>
        ) : (
          <button type="button" className="secondary-button" onClick={onBackToMenu}>
            Back to menu
          </button>
        )}
      </div>
    </main>
  )
}

OrderTracker.propTypes = {
  tableLabel: PropTypes.string.isRequired,
  orderRef: PropTypes.string.isRequired,
  trackingToken: PropTypes.string.isRequired,
  onBackToMenu: PropTypes.func.isRequired,
  onStartNewOrder: PropTypes.func.isRequired,
}
