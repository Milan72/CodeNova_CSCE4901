import { AuthenticatedWorkspace } from './AuthenticatedWorkspace'
import { AuthLayout } from '../features/auth/AuthLayout'
import { LoginPage } from '../features/auth/LoginPage'
import { useAuth } from '../features/auth/useAuth'
import '../features/auth/auth.css'

function App() {
  const { state, signIn, logout, authenticatedRequest } = useAuth()

  if (state.status === 'authenticated') {
    return <AuthenticatedWorkspace key={`${state.user.id}:${state.user.role}`} user={state.user}
      request={authenticatedRequest} onLogout={logout} />
  }

  return (
    <AuthLayout>
      <LoginPage loading={state.status === 'signing-in'} message={state.message} onSignIn={signIn} />
    </AuthLayout>
  )
}

export default App
