import { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { formatPeso } from '../orderStatus.js'
import { QuantityStepper } from './QuantityStepper.jsx'

// Photo for a dish. Falls back to the dish initial when there is no photo or
// the link fails, so a broken image never leaves an empty box.
export function MenuPhoto({ item, className = 'cx-item-media' }) {
  const [failedUrl, setFailedUrl] = useState(null)
  const showPhoto = item.imageUrl && failedUrl !== item.imageUrl
  return (
    <div className={`${className}${showPhoto ? ' has-photo' : ''}`} aria-hidden="true">
      {showPhoto ? (
        <img
          src={item.imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(item.imageUrl)}
        />
      ) : (
        <span>{item.name.charAt(0)}</span>
      )}
    </div>
  )
}

MenuPhoto.propTypes = {
  item: PropTypes.shape({ imageUrl: PropTypes.string, name: PropTypes.string.isRequired }).isRequired,
  className: PropTypes.string,
}

function MenuItemCard({ item, quantity, onSetQuantity }) {
  const soldOut = !item.isAvailable
  return (
    <article className={`cx-item${soldOut ? ' is-sold-out' : ''}`}>
      <MenuPhoto item={item} />
      <div className="cx-item-body">
        <div className="cx-item-head">
          <h3>{item.name}</h3>
          {soldOut && <span className="cx-badge">Sold out</span>}
        </div>
        {item.description && <p className="cx-item-desc">{item.description}</p>}
        <div className="cx-item-foot">
          <span className="cx-price">{formatPeso(item.price)}</span>
          {soldOut ? null : quantity > 0 ? (
            <QuantityStepper name={item.name} quantity={quantity} onChange={(next) => onSetQuantity(item, next)} />
          ) : (
            <button type="button" className="cx-add" onClick={() => onSetQuantity(item, 1)} aria-label={`Add ${item.name}`}>
              Add
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

MenuItemCard.propTypes = {
  item: PropTypes.object.isRequired,
  quantity: PropTypes.number.isRequired,
  onSetQuantity: PropTypes.func.isRequired,
}

export function MenuView({ tableLabel, categories, cart, onSetQuantity, activeOrderRef, onViewOrder }) {
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState(categories[0]?.id || null)
  const sectionRefs = useRef(new Map())

  const visibleCategories = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return categories
      .map((category) => ({
        ...category,
        items: needle
          ? category.items.filter(
              (item) =>
                item.name.toLowerCase().includes(needle) || (item.description || '').toLowerCase().includes(needle)
            )
          : category.items,
      }))
      .filter((category) => category.items.length > 0)
  }, [categories, query])

  // Highlight the category tab for the section currently in view.
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting)
        if (visible.length) setActiveCategory(visible[0].target.dataset.categoryId)
      },
      { rootMargin: '-140px 0px -60% 0px' }
    )
    sectionRefs.current.forEach((node) => node && observer.observe(node))
    return () => observer.disconnect()
  }, [visibleCategories])

  function jumpTo(categoryId) {
    setActiveCategory(categoryId)
    const node = sectionRefs.current.get(categoryId)
    if (node) window.scrollTo({ top: node.getBoundingClientRect().top + window.scrollY - 120, behavior: 'smooth' })
  }

  return (
    <main className="cx-shell cx-menu">
      <header className="cx-hero">
        <p className="cx-script">MESA</p>
        <p className="cx-eyebrow">{tableLabel}</p>
        <h1 className="cx-title">
          Order from <em>your table</em>
        </h1>
        <p className="cx-muted">Choose your dishes, submit, then pay at the counter with your order QR.</p>
      </header>

      {activeOrderRef && (
        <button type="button" className="cx-order-banner" onClick={onViewOrder}>
          <span className="cx-eyebrow">Your order</span>
          <span>{activeOrderRef}</span>
          <span className="cx-banner-link">Track →</span>
        </button>
      )}

      <div className="cx-sticky">
        <label className="cx-search">
          <span className="visually-hidden">Search the menu</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search the menu"
            autoComplete="off"
          />
        </label>
        {!query && (
          <nav className="cx-tabs" aria-label="Menu categories">
            {categories
              .filter((category) => category.items.length > 0)
              .map((category) => (
                <button
                  key={category.id}
                  type="button"
                  className={activeCategory === category.id ? 'is-active' : ''}
                  aria-current={activeCategory === category.id ? 'true' : undefined}
                  onClick={() => jumpTo(category.id)}
                >
                  {category.name}
                </button>
              ))}
          </nav>
        )}
      </div>

      {visibleCategories.length === 0 ? (
        <p className="cx-empty">{query ? `Nothing on the menu matches “${query}”.` : 'The menu is empty right now.'}</p>
      ) : (
        visibleCategories.map((category) => (
          <section
            key={category.id}
            className="cx-section"
            data-category-id={category.id}
            ref={(node) => {
              if (node) sectionRefs.current.set(category.id, node)
              else sectionRefs.current.delete(category.id)
            }}
          >
            <h2 className="cx-section-title">{category.name}</h2>
            <div className="cx-items">
              {category.items.map((item) => (
                <MenuItemCard
                  key={item.id}
                  item={item}
                  quantity={cart[item.id]?.quantity || 0}
                  onSetQuantity={onSetQuantity}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </main>
  )
}

MenuView.propTypes = {
  tableLabel: PropTypes.string.isRequired,
  categories: PropTypes.array.isRequired,
  cart: PropTypes.object.isRequired,
  onSetQuantity: PropTypes.func.isRequired,
  activeOrderRef: PropTypes.string,
  onViewOrder: PropTypes.func.isRequired,
}
