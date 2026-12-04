import { AuthIcon } from './AuthIcon'
import { roleLabels } from './authApi'
import type { CurrentUser } from './authApi'

export function AuthenticatedPage({ user, onLogout, onOpenPatients }: {
  user: CurrentUser; onLogout: () => void; onOpenPatients?: () => void
}) {
  return (
    <div className="authenticated-page">
      <span className="prototype-badge"><AuthIcon name="flask" />Clinical demonstration workspace</span>
      <h1>You’re signed in</h1>
      <p className="auth-subtitle">Welcome to Code Nova.</p>
      <div className="account-summary">
        <AuthIcon name={user.role} />
        <dl>
          <dt>Account</dt><dd>{user.email}</dd>
          <dt>Role</dt><dd>{roleLabels[user.role]}</dd>
        </dl>
      </div>
      <p className="placeholder-message">Your dashboard is not available yet. Appointment screens will be added in a future milestone.</p>
      {onOpenPatients && <p><button className="primary-button" type="button" onClick={onOpenPatients}>
        <AuthIcon name="patient" />Patient Directory
      </button></p>}
      {user.role === 'patient' && <p className="session-note">The staff patient directory is not available to patient accounts.</p>}
      <p className="session-note">This session stays in memory only. Refreshing or closing this page signs you out.</p>
      <button className="primary-button" type="button" onClick={onLogout}><AuthIcon name="login" />Log out</button>
    </div>
  )
}
