import { lazy, Suspense, useState, useCallback } from 'react'
import { useAuth } from '../../context/useAuth.js'
import { PinPadModal } from '../auth/PinPadModal.jsx'
import { StationSettingsModal } from './components/StationSettingsModal.jsx'
import { AnalyticsToolbar } from './components/AnalyticsToolbar.jsx'
import { getPresetDateRange } from './utils/analyticsFormatters.js'
import { StaffAvatar } from '../../shared/components/StaffAvatar.jsx'
import './owner.css'

const MenuManagement = lazy(() => import('./components/MenuManagement.jsx').then((m) => ({ default: m.MenuManagement })))
const TableManagement = lazy(() => import('./components/TableManagement.jsx').then((m) => ({ default: m.TableManagement })))
const StaffManagement = lazy(() => import('./components/StaffManagement.jsx').then((m) => ({ default: m.StaffManagement })))
const OwnerDashboard = lazy(() => import('./components/OwnerDashboard.jsx').then((m) => ({ default: m.OwnerDashboard })))
const AnalyticsReports = lazy(() => import('./components/AnalyticsReports.jsx').then((m) => ({ default: m.AnalyticsReports })))
const AiAdvisor = lazy(() => import('./components/AiAdvisor.jsx').then((m) => ({ default: m.AiAdvisor })))
const PlanningWorkspace = lazy(() => import('./components/PlanningWorkspace.jsx').then((m) => ({ default: m.PlanningWorkspace })))

// Plain section names: the rail, the page title and the tab order all read the same.
const TABS = [
  { key: 'overview', label: 'Overview', description: 'Sales, peak hours and recent orders at a glance.' },
  { key: 'menu', label: 'Menu', description: 'Categories, dishes, prices and what is in stock.' },
  { key: 'tables', label: 'Tables', description: 'Dining tables and the QR codes customers scan to order.' },
  { key: 'staff', label: 'Staff', description: 'Accounts, roles and quick-switch PINs.' },
  { key: 'reports', label: 'Reports', description: 'Comparisons, menu engineering and exports.' },
  { key: 'ai', label: 'AI Advisor', adminOnly: true, description: 'Plain-language explanations of your numbers, with forecasts.' },
  { key: 'planning', label: 'Planning', adminOnly: true, description: 'Stock, prep and purchasing from paid sales.' },
]

function buildDefaultFilter(sourceMode = 'live') {
  const range = getPresetDateRange('7d')
  return {
    preset: '7d',
    from: range.from,
    to: range.to,
    sourceMode,
    compare: false,
    categoryId: 'all',
    paymentMethod: 'all',
  }
}

export function OwnerHome() {
  const { session, logout, lockScreen, switchStaff, updatePin, shiftRemainingFormatted } = useAuth()
  const [isPinModalOpen, setIsPinModalOpen] = useState(false)
  const [isStationModalOpen, setIsStationModalOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('overview')

  // Shared analytics filter state (lifted for Overview + Reports)
  const [analyticsFilter, setAnalyticsFilter] = useState(() => buildDefaultFilter('live'))
  const [reportsSubView, setReportsSubView] = useState('comparisons')
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [isAnalyticsLoading, setIsAnalyticsLoading] = useState(false)

  const handleRefresh = useCallback(() => {
    setRefreshNonce((k) => k + 1)
  }, [])

  const handleFilterChange = useCallback((next) => {
    setAnalyticsFilter(next)
  }, [])

  const handleSwitchToPreview = useCallback(() => {
    setAnalyticsFilter((prev) => ({ ...prev, sourceMode: 'preview' }))
  }, [])

  const handleResetRange = useCallback(() => {
    setAnalyticsFilter((prev) => buildDefaultFilter(prev.sourceMode))
  }, [])

  const isAdmin = (session?.staff?.role || 'admin') === 'admin'
  const visibleTabs = TABS.filter((tab) => !tab.adminOnly || isAdmin)
  const showToolbar = activeTab === 'overview' || activeTab === 'reports' || activeTab === 'ai'
  const currentTab = visibleTabs.find((tab) => tab.key === activeTab) || visibleTabs[0]

  return (
    <main className="owner-shell">
      <div className="owner-workspace">
        <nav className="owner-rail" aria-label="Workspace sections">
          <div className="owner-rail-brand" aria-hidden="true">MESA</div>
          {visibleTabs.map((tab, index) => (
            <button
              key={tab.key}
              className={`owner-rail-item ${activeTab === tab.key ? 'owner-rail-item--active' : ''}`}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              aria-current={activeTab === tab.key ? 'page' : undefined}
            >
              <span className="owner-rail-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <span className="owner-rail-label">{tab.label}</span>
            </button>
          ))}
        </nav>

        <div className="owner-container">
        <section className="owner-card">
          {/* ── Header Bar ──────────────────────────────────────── */}
          <header className="owner-header-bar">
            <div>
              <span className="editorial-eyebrow">MESA &bull; Owner workspace</span>
              <h1 className="owner-page-title">{currentTab.label}</h1>
              <p className="owner-page-subtitle">{currentTab.description}</p>
            </div>

            <div className="terminal-actions">
              <button
                className="action-pill"
                type="button"
                onClick={() => setIsStationModalOpen(true)}
                title="Station settings, PIN, and session info"
              >
                Station &amp; PIN
              </button>
              <button
                className="action-pill"
                type="button"
                onClick={() => setIsPinModalOpen(true)}
                title="Switch floor operator via 4-digit PIN"
              >
                Switch operator
              </button>
              <button
                className="action-pill"
                type="button"
                onClick={lockScreen}
                title="Lock terminal screen immediately"
              >
                Lock
              </button>
            </div>
          </header>

          {/* ── Analytics Toolbar (shared by Overview & Reports) ── */}
          <div className="owner-content-transition" key={activeTab}>
          <Suspense fallback={<div className="mgmt-empty" role="status">Loading section…</div>}>
          {showToolbar && (
            <AnalyticsToolbar
              filter={analyticsFilter}
              onFilterChange={handleFilterChange}
              onRefresh={handleRefresh}
              isLoading={isAnalyticsLoading}
            />
          )}

          {/* ── Tab Content ─────────────────────────────────────── */}
          {activeTab === 'overview' && (
            <OwnerDashboard
              filter={analyticsFilter}
              refreshNonce={refreshNonce}
              onNavigateReports={() => setActiveTab('reports')}
              onNavigatePlanning={() => setActiveTab('planning')}
              onSwitchToPreview={handleSwitchToPreview}
              onResetRange={handleResetRange}
              onLoadingChange={setIsAnalyticsLoading}
            />
          )}

          {activeTab === 'menu' && <MenuManagement />}
          {activeTab === 'tables' && <TableManagement />}
          {activeTab === 'staff' && <StaffManagement />}

          {activeTab === 'reports' && (
            <AnalyticsReports
              filter={analyticsFilter}
              subView={reportsSubView}
              onSubViewChange={setReportsSubView}
              refreshNonce={refreshNonce}
              onSwitchToPreview={handleSwitchToPreview}
              onLoadingChange={setIsAnalyticsLoading}
            />
          )}

          {activeTab === 'ai' && isAdmin && (
            <AiAdvisor
              filter={analyticsFilter}
              refreshNonce={refreshNonce}
              onSwitchToPreview={handleSwitchToPreview}
              onLoadingChange={setIsAnalyticsLoading}
            />
          )}
          {activeTab === 'planning' && isAdmin && <PlanningWorkspace />}
          </Suspense>

          {/* ── Compact Station Footer Strip ──────────────────── */}
          </div>

          <footer className="owner-station-strip no-print">
            <span className="owner-station-meta">
              <StaffAvatar name={session?.staff?.fullName} photoUrl={session?.staff?.photoUrl} size="sm" />
              {session?.staff?.fullName || 'Operator'} &bull;{' '}
              <span className="owner-role">{session?.staff?.role || 'admin'}</span> &bull;{' '}
              {shiftRemainingFormatted || 'Shift in progress'}
            </span>
            <button className="quiet-link" type="button" onClick={logout}>
              Sign out &rarr;
            </button>
          </footer>
        </section>
        </div>
      </div>

      {/* PIN Shift Switch Modal */}
      <PinPadModal
        isOpen={isPinModalOpen}
        onClose={() => setIsPinModalOpen(false)}
        activeStaffId={session?.staff?.id}
        onSwitchSuccess={switchStaff}
      />

      {/* Station Settings Modal */}
      <StationSettingsModal
        isOpen={isStationModalOpen}
        onClose={() => setIsStationModalOpen(false)}
        session={session}
        logout={logout}
        updatePin={updatePin}
        shiftRemainingFormatted={shiftRemainingFormatted}
      />
    </main>
  )
}
