import PropTypes from 'prop-types'
import { useState } from 'react'
import { useAuth } from '../../context/useAuth.js'
import { PinPadModal } from '../../features/auth/PinPadModal.jsx'
import { StaffAvatar } from '../components/StaffAvatar.jsx'
import './station.css'

const STATUS_LABELS = {
  live: 'Live',
  connecting: 'Connecting',
  polling: 'Auto-refresh',
}

export function LiveIndicator({ status, lastSyncedAt }) {
  const title = lastSyncedAt ? `Last synced ${lastSyncedAt.toLocaleTimeString('en-PH')}` : 'Not synced yet'
  return (
    <span className={`st-live st-live--${status}`} title={title} role="status">
      <span className="st-live-dot" aria-hidden="true" />
      {STATUS_LABELS[status] || status}
    </span>
  )
}

LiveIndicator.propTypes = {
  status: PropTypes.oneOf(['live', 'connecting', 'polling']).isRequired,
  lastSyncedAt: PropTypes.instanceOf(Date),
}

// Header and footer shared by floor terminals (cashier POS and kitchen display).
export function StationShell({ eyebrow, brandScript, tone = 'light', indicator, children }) {
  const { session, logout, lockScreen, switchStaff, shiftRemainingFormatted } = useAuth()
  const [isPinOpen, setIsPinOpen] = useState(false)

  return (
    <main className={`st-shell st-shell--${tone}`}>
      <header className="st-header">
        <div className="st-header-brand">
          <span className="st-eyebrow">{eyebrow}</span>
          <div className="st-brand">
            MESA <span className="st-brand-script">{brandScript}</span>
          </div>
        </div>
        <div className="st-header-actions">
          {indicator}
          <span className="st-operator">
            <StaffAvatar name={session?.staff?.fullName} photoUrl={session?.staff?.photoUrl} size="sm" />
            <span className="st-operator-name">{session?.staff?.fullName || 'Operator'}</span>
          </span>
          <button className="st-pill" type="button" onClick={() => setIsPinOpen(true)}>
            Switch operator
          </button>
          <button className="st-pill" type="button" onClick={lockScreen}>
            Lock
          </button>
        </div>
      </header>

      <div className="st-body">{children}</div>

      <footer className="st-footer">
        <span>
          {session?.staff?.fullName || 'Operator'} &bull; <span className="st-upper">{session?.staff?.role}</span>
          {shiftRemainingFormatted ? <> &bull; {shiftRemainingFormatted}</> : null}
        </span>
        <button className="st-quiet" type="button" onClick={logout}>
          Sign out &rarr;
        </button>
      </footer>

      <PinPadModal
        isOpen={isPinOpen}
        onClose={() => setIsPinOpen(false)}
        activeStaffId={session?.staff?.id}
        onSwitchSuccess={switchStaff}
      />
    </main>
  )
}

StationShell.propTypes = {
  eyebrow: PropTypes.string.isRequired,
  brandScript: PropTypes.string.isRequired,
  tone: PropTypes.oneOf(['light', 'dark']),
  indicator: PropTypes.node,
  children: PropTypes.node.isRequired,
}
