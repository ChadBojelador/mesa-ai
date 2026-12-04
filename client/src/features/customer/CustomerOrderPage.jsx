import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { getCustomerMenu, getCustomerTable, submitOrder } from '../../shared/api/customerApi.js'
import { MenuView } from './components/MenuView.jsx'
import { CartSheet } from './components/CartSheet.jsx'
import {
  createIdempotencyKey,
  loadActiveOrder,
  loadCart,
  saveActiveOrder,
  saveCart,
} from './customerStorage.js'
import { formatPeso, MAX_LINES, MAX_QUANTITY } from './orderStatus.js'
import './customer.css'

// The tracker brings the QR library and, with Realtime on, supabase-js. Load it
// only when an order exists, so the menu reaches the phone sooner. Opening the
// cart prefetches it, so the tracker shows straight after submitting.
const loadOrderTracker = () => import('./components/OrderTracker.jsx')
const OrderTracker = lazy(() => loadOrderTracker().then((module) => ({ default: module.OrderTracker })))

// Customer flow for one table: menu, cart, submit, then order QR and tracking.
export function CustomerOrderPage({ tableCode }) {
  const [table, setTable] = useState(null)
  const [categories, setCategories] = useState([])
  const [loadState, setLoadState] = useState('loading')
  const [loadError, setLoadError] = useState('')
  const [cart, setCart] = useState(() => loadCart(tableCode))
  const [isCartOpen, setIsCartOpen] = useState(false)
  const [customerNotes, setCustomerNotes] = useState('')
  const [submitState, setSubmitState] = useState({ busy: false, error: '' })
  const [activeOrder, setActiveOrder] = useState(() => loadActiveOrder(tableCode))
  const [view, setView] = useState(() => (loadActiveOrder(tableCode) ? 'order' : 'menu'))

  // One idempotency key per cart version, so a retried submit never duplicates the order.
  const idempotencyKeyRef = useRef(createIdempotencyKey())
  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey()
  }, [cart, customerNotes])

  useEffect(() => {
    saveCart(tableCode, cart)
  }, [tableCode, cart])

  const loadMenu = useCallback(async () => {
    const menu = await getCustomerMenu()
    setCategories(menu.categories || [])
    return menu.categories || []
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoadState('loading')
      try {
        const [tableResult, menu] = await Promise.all([getCustomerTable(tableCode), getCustomerMenu()])
        if (cancelled) return
        setTable(tableResult)
        setCategories(menu.categories || [])
        setLoadState('ready')
      } catch (error) {
        if (cancelled) return
        setLoadError(
          error.code === 'TABLE_NOT_FOUND'
            ? 'This table QR code is not active. Please ask a staff member for help.'
            : error.message
        )
        setLoadState(error.code === 'TABLE_NOT_FOUND' ? 'no-table' : 'error')
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [tableCode])

  // Cart lines always use the latest menu names and prices, and skip items no longer on the menu.
  const itemsById = useMemo(() => {
    const map = new Map()
    for (const category of categories) for (const item of category.items) map.set(item.id, item)
    return map
  }, [categories])

  const cartLines = useMemo(
    () =>
      Object.entries(cart)
        .filter(([id]) => itemsById.has(id))
        .map(([id, line]) => {
          const item = itemsById.get(id)
          return { ...line, id, name: item.name, price: item.price, imageUrl: item.imageUrl, isAvailable: item.isAvailable }
        }),
    [cart, itemsById]
  )
  const cartCount = cartLines.reduce((sum, line) => sum + line.quantity, 0)
  const cartTotal = cartLines.reduce((sum, line) => sum + line.quantity * line.price, 0)

  function setQuantity(item, quantity) {
    setSubmitState((state) => ({ ...state, error: '' }))
    setCart((current) => {
      const next = { ...current }
      const clamped = Math.min(MAX_QUANTITY, Math.max(0, quantity))
      if (clamped === 0) {
        delete next[item.id]
      } else if (next[item.id] || Object.keys(next).length < MAX_LINES) {
        next[item.id] = { name: item.name, price: item.price, notes: '', ...next[item.id], quantity: clamped }
      }
      return next
    })
  }

  function setLineNotes(id, notes) {
    setCart((current) => (current[id] ? { ...current, [id]: { ...current[id], notes } } : current))
  }

  async function handleSubmit() {
    if (!cartLines.length || submitState.busy) return
    const unavailable = cartLines.find((line) => !line.isAvailable)
    if (unavailable) {
      setSubmitState({ busy: false, error: `${unavailable.name} is sold out. Remove it to continue.` })
      return
    }

    setSubmitState({ busy: true, error: '' })
    try {
      const order = await submitOrder({
        tableCode,
        idempotencyKey: idempotencyKeyRef.current,
        customerNotes: customerNotes.trim() || undefined,
        items: cartLines.map((line) => ({
          menuItemId: line.id,
          quantity: line.quantity,
          ...(line.notes?.trim() ? { notes: line.notes.trim() } : {}),
        })),
      })
      const stored = { orderRef: order.orderRef, trackingToken: order.trackingToken }
      saveActiveOrder(tableCode, stored)
      setActiveOrder(stored)
      setCart({})
      setCustomerNotes('')
      setIsCartOpen(false)
      setSubmitState({ busy: false, error: '' })
      setView('order')
      window.scrollTo(0, 0)
    } catch (error) {
      let message = error.message
      if (['ITEM_SOLD_OUT', 'ITEM_INACTIVE', 'ITEM_MISSING'].includes(error.code)) {
        const name = error.details?.itemName
        message = name
          ? `${name} is no longer available. Remove it and submit again.`
          : 'An item in your cart is no longer available. Please review your cart.'
        loadMenu().catch(() => {})
      } else if (error.code === 'RATE_LIMITED') {
        message = 'Too many attempts. Please wait a moment and try again.'
      }
      setSubmitState({ busy: false, error: message })
    }
  }

  const closeCart = useCallback(() => setIsCartOpen(false), [])

  useEffect(() => {
    if (isCartOpen || activeOrder) loadOrderTracker().catch(() => {})
  }, [isCartOpen, activeOrder])

  function startNewOrder() {
    saveActiveOrder(tableCode, null)
    setActiveOrder(null)
    setView('menu')
    window.scrollTo(0, 0)
  }

  if (loadState === 'loading') {
    return (
      <main className="cx-shell cx-center" aria-live="polite">
        <p className="cx-script">MESA</p>
        <p className="cx-eyebrow">Setting your table</p>
      </main>
    )
  }

  if (loadState === 'no-table' || loadState === 'error') {
    return (
      <main className="cx-shell cx-center">
        <p className="cx-script">MESA</p>
        <h1 className="cx-title">{loadState === 'no-table' ? 'Table not found' : 'We could not load the menu'}</h1>
        <p className="cx-muted cx-narrow">{loadError}</p>
        {loadState === 'error' && (
          <button type="button" className="primary-button" onClick={() => window.location.reload()}>
            Try again
          </button>
        )}
      </main>
    )
  }

  if (view === 'order' && activeOrder) {
    return (
      <Suspense
        fallback={
          <main className="cx-shell cx-center" aria-live="polite">
            <p className="cx-script">MESA</p>
            <p className="cx-eyebrow">Loading your order</p>
          </main>
        }
      >
        <OrderTracker
          tableLabel={table?.label || tableCode}
          orderRef={activeOrder.orderRef}
          trackingToken={activeOrder.trackingToken}
          onBackToMenu={() => setView('menu')}
          onStartNewOrder={startNewOrder}
        />
      </Suspense>
    )
  }

  return (
    <>
      <MenuView
        tableLabel={table?.label || tableCode}
        categories={categories}
        cart={cart}
        onSetQuantity={setQuantity}
        activeOrderRef={activeOrder?.orderRef || null}
        onViewOrder={() => setView('order')}
      />
      {cartCount > 0 && !isCartOpen && (
        <button type="button" className="cx-cart-fab" onClick={() => setIsCartOpen(true)}>
          <span className="cx-cart-fab-count">{cartCount}</span>
          <span>View cart</span>
          <span className="cx-cart-fab-total">
            {formatPeso(cartTotal)}
          </span>
        </button>
      )}
      <CartSheet
        isOpen={isCartOpen}
        lines={cartLines}
        total={cartTotal}
        customerNotes={customerNotes}
        onCustomerNotesChange={setCustomerNotes}
        onSetQuantity={(line, quantity) => setQuantity(line, quantity)}
        onSetLineNotes={setLineNotes}
        onClose={closeCart}
        onSubmit={handleSubmit}
        isSubmitting={submitState.busy}
        error={submitState.error}
      />
    </>
  )
}

CustomerOrderPage.propTypes = {
  tableCode: PropTypes.string.isRequired,
}
