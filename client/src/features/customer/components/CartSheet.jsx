import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { formatPeso, ITEM_NOTE_LIMIT, ORDER_NOTE_LIMIT } from '../orderStatus.js'
import { QuantityStepper } from './QuantityStepper.jsx'
import { MenuPhoto } from './MenuView.jsx'

function CartLine({ line, onSetQuantity, onSetNotes }) {
  const [showNotes, setShowNotes] = useState(Boolean(line.notes))
  return (
    <li className={`cx-line${line.isAvailable ? '' : ' is-sold-out'}`}>
      <div className="cx-line-main">
        <MenuPhoto item={line} className="cx-line-media" />
        <div className="cx-line-info">
          <p className="cx-line-name">{line.name}</p>
          <p className="cx-line-meta">
            {line.isAvailable ? `${formatPeso(line.price)} each` : 'Sold out. Remove to continue.'}
          </p>
        </div>
        <div className="cx-line-side">
          <QuantityStepper name={line.name} quantity={line.quantity} onChange={(next) => onSetQuantity(line, next)} />
          <span className="cx-price">{formatPeso(line.price * line.quantity)}</span>
        </div>
      </div>
      {showNotes ? (
        <label className="cx-field">
          <span className="cx-eyebrow">Instructions for {line.name}</span>
          <input
            type="text"
            value={line.notes || ''}
            maxLength={ITEM_NOTE_LIMIT}
            onChange={(event) => onSetNotes(line.id, event.target.value)}
            placeholder="e.g. no onions, extra rice"
          />
        </label>
      ) : (
        <button type="button" className="quiet-button cx-note-toggle" onClick={() => setShowNotes(true)}>
          + Add instructions
        </button>
      )}
    </li>
  )
}

CartLine.propTypes = {
  line: PropTypes.object.isRequired,
  onSetQuantity: PropTypes.func.isRequired,
  onSetNotes: PropTypes.func.isRequired,
}

export function CartSheet({
  isOpen,
  lines,
  total,
  customerNotes,
  onCustomerNotesChange,
  onSetQuantity,
  onSetLineNotes,
  onClose,
  onSubmit,
  isSubmitting,
  error,
}) {
  useEffect(() => {
    if (!isOpen) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function handleKey(event) {
      if (event.key === 'Escape' && !isSubmitting) onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', handleKey)
    }
  }, [isOpen, isSubmitting, onClose])

  useEffect(() => {
    if (isOpen && lines.length === 0) onClose()
  }, [isOpen, lines.length, onClose])

  if (!isOpen) return null

  return (
    <div className="cx-overlay" onClick={() => !isSubmitting && onClose()}>
      <section
        className="cx-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cx-cart-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="cx-sheet-head">
          <div>
            <p className="cx-eyebrow">Review</p>
            <h2 id="cx-cart-title" className="cx-sheet-title">
              Your cart
            </h2>
          </div>
          <button type="button" className="quiet-button" onClick={onClose} disabled={isSubmitting}>
            Close
          </button>
        </header>

        <ul className="cx-lines">
          {lines.map((line) => (
            <CartLine key={line.id} line={line} onSetQuantity={onSetQuantity} onSetNotes={onSetLineNotes} />
          ))}
        </ul>

        <label className="cx-field">
          <span className="cx-eyebrow">Notes for the whole order</span>
          <textarea
            rows={2}
            value={customerNotes}
            maxLength={ORDER_NOTE_LIMIT}
            onChange={(event) => onCustomerNotesChange(event.target.value)}
            placeholder="Allergies, serving preferences"
          />
        </label>

        <div className="cx-total">
          <span className="cx-eyebrow">Total</span>
          <span className="cx-total-value">{formatPeso(total)}</span>
        </div>
        <p className="cx-fine">The final total is confirmed by the restaurant when you submit.</p>

        {error && (
          <p className="cx-error" role="alert">
            {error}
          </p>
        )}

        <button
          type="button"
          className="primary-button cx-submit"
          onClick={onSubmit}
          disabled={isSubmitting || lines.length === 0}
        >
          {isSubmitting ? 'Submitting…' : 'Submit order'}
        </button>
      </section>
    </div>
  )
}

CartSheet.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  lines: PropTypes.array.isRequired,
  total: PropTypes.number.isRequired,
  customerNotes: PropTypes.string.isRequired,
  onCustomerNotesChange: PropTypes.func.isRequired,
  onSetQuantity: PropTypes.func.isRequired,
  onSetLineNotes: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
  onSubmit: PropTypes.func.isRequired,
  isSubmitting: PropTypes.bool.isRequired,
  error: PropTypes.string,
}
