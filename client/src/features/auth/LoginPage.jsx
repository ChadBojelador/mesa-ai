import PropTypes from 'prop-types'
import { useState } from 'react'
import { useAuth } from '../../context/useAuth.js'
import { PasswordInput } from '../../shared/components/PasswordInput.jsx'

export function LoginPage({ onOpenOwner }) {
  const { session, isVerifying, login } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const stored = await login(email, password, remember)
      onOpenOwner(stored?.staff?.role)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-shell">
      <div className="auth-center-card">
      <section className="auth-story" aria-label="MESA AI station access">
        <div className="story-header">
          <div className="brand">
            MESA <span className="brand-script">atelier</span>
          </div>
        </div>

        <div className="story-copy">
          <span className="editorial-quote">service as an art form</span>
          <h1>
            Refined operations, <em>effortless</em> hospitality.
          </h1>
          <p>
            Table ordering, the cashier counter, the kitchen pass and owner analytics in one place.
          </p>
        </div>

        <div className="shift-note">
          <span className="status-dot" aria-hidden="true" />
          <span>Shifts last 6 hours &bull; PIN unlock in between</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="login-card">
          <span className="editorial-eyebrow">Staff access</span>
          <h2>Sign in</h2>
          <p className="login-intro">
            Use your staff email and password. You will go straight to your station.
          </p>

          {session && !isVerifying ? (
            <button
              className="primary-button"
              type="button"
              style={{ width: '100%' }}
              onClick={() => onOpenOwner(session.staff.role)}
            >
              Continue as {session.staff.fullName} &rarr;
            </button>
          ) : (
            <form className="login-form" onSubmit={handleSubmit}>
              <label className="field" htmlFor="email">
                <span>Email</span>
                <input
                  autoComplete="email"
                  id="email"
                  name="email"
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@restaurant.com"
                  required
                  type="email"
                  value={email}
                />
              </label>

              <label className="field" htmlFor="password">
                <span>Password</span>
                <PasswordInput
                  autoComplete="current-password"
                  id="password"
                  minLength="1"
                  name="password"
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  value={password}
                />
              </label>

              {/* Remember this terminal / persistent storage */}
              <label className="checkbox-field" htmlFor="remember">
                <input
                  id="remember"
                  name="remember"
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span>
                  <strong>Remember this device</strong>. Stay signed in if the tab is closed.
                </span>
              </label>

              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}

              <button
                className="primary-button"
                disabled={isSubmitting}
                type="submit"
              >
                {isSubmitting ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}

          <p className="login-footer">
            Cashier and kitchen stations ask for a password once every 6 hours.
            In between, staff unlock with their 4-digit PIN.
          </p>
        </div>
      </section>
      </div>
    </main>
  )
}

LoginPage.propTypes = {
  onOpenOwner: PropTypes.func.isRequired,
}
