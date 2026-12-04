import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { AuthIcon } from './AuthIcon'
import { roleLabels } from './authApi'
import type { Role } from './authApi'

interface LoginPageProps {
  loading: boolean
  message: string | null
  onSignIn: (email: string, password: string) => Promise<void>
}

export function LoginPage({ loading, message, onSignIn }: LoginPageProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [selectedRole, setSelectedRole] = useState<Role>('physician')
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const emailInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const cleanEmail = email.trim()
    const nextErrors: typeof errors = {}
    if (!cleanEmail) nextErrors.email = 'Enter your work email.'
    else if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      nextErrors.email = 'Enter a valid email address.'
    }
    if (!password) nextErrors.password = 'Enter your password.'
    else if (password.length > 1024) nextErrors.password = 'Password must be 1,024 characters or fewer.'
    setErrors(nextErrors)
    if (nextErrors.email || nextErrors.password) {
      if (nextErrors.email) emailInput.current?.focus()
      else passwordInput.current?.focus()
      return
    }
    // The chosen role is a visual preference, never an authentication input.
    void onSignIn(cleanEmail, password)
    setPassword('')
    setShowPassword(false)
  }

  return (
    <>
      <span className="prototype-badge"><AuthIcon name="flask" />Prototype / demo authentication</span>
      <h1>Welcome back</h1>
      <p className="auth-subtitle">Sign in to continue to the clinical demonstration workspace.</p>

      {message && <div className="auth-alert" role="alert"><AuthIcon name="info" /><span>{message}</span></div>}

      <form className="login-form" onSubmit={submit} noValidate aria-busy={loading}>
        <div className="form-field">
          <label htmlFor="login-email">Work email</label>
          <div className={`input-frame${errors.email ? ' has-error' : ''}`}>
            <AuthIcon name="mail" />
            <input ref={emailInput} id="login-email" name="email" type="email" autoComplete="username"
              placeholder="you@example.com" required maxLength={254} disabled={loading}
              value={email} onChange={(event) => setEmail(event.target.value)}
              aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : undefined} />
          </div>
          <div className="field-message" id="email-error">{errors.email}</div>
        </div>

        <div className="form-field">
          <label htmlFor="login-password">Password</label>
          <div className={`input-frame${errors.password ? ' has-error' : ''}`}>
            <AuthIcon name="lock" />
            <input ref={passwordInput} id="login-password" name="password" type={showPassword ? 'text' : 'password'}
              autoComplete="current-password" placeholder="Enter your password" required maxLength={1024}
              disabled={loading} value={password} onChange={(event) => setPassword(event.target.value)}
              aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-error' : undefined} />
          </div>
          <div className="field-message" id="password-error">{errors.password}</div>
        </div>

        <div className="session-options">
          <label className="remember-option" title="Unavailable: sessions are kept in memory only.">
            <input type="checkbox" disabled aria-describedby="unsupported-options" />Remember this demo session
          </label>
          <button className="text-button" type="button" disabled={loading} aria-controls="login-password"
            aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>
            {showPassword ? 'Hide password' : 'Show password'}
          </button>
        </div>

        <button className="primary-button" type="submit" disabled={loading}>
          <AuthIcon name="login" />{loading ? 'Signing in…' : 'Sign in to demo'}
        </button>
        <span className="visually-hidden" role="status" aria-live="polite">{loading ? 'Signing in. Please wait.' : ''}</span>

        <div className="recovery-option">
          <button className="text-button" type="button" disabled aria-describedby="unsupported-options">Forgot password?</button>
          <p id="unsupported-options">Remember-session and password recovery options are not available yet.</p>
        </div>
      </form>

      <div className="role-divider"><span>Explore demo as…</span></div>
      <div className="role-options" role="group" aria-label="Role selection (visual only)" aria-describedby="role-notice">
        {(['physician', 'clinic_staff', 'administrator', 'patient'] as const).map((role) => (
          <button key={role} type="button" className="role-card" aria-pressed={selectedRole === role}
            disabled={loading} onClick={() => setSelectedRole(role)}>
            <AuthIcon name={role} /><span>{roleLabels[role]}</span>
          </button>
        ))}
      </div>
      <p className="role-notice" id="role-notice"><AuthIcon name="info" />
        <span>Role selection changes presentation only. Your signed-in account determines access.</span>
      </p>
    </>
  )
}
