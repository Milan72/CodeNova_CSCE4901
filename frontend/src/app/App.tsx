import { AuthenticatedPage } from '../features/auth/AuthenticatedPage'
import { AuthLayout } from '../features/auth/AuthLayout'
import { LoginPage } from '../features/auth/LoginPage'
import { useAuth } from '../features/auth/useAuth'
import '../features/auth/auth.css'

function App() {
  const { state, signIn, logout } = useAuth()

  return (
    <AuthLayout>
      {state.status === 'authenticated'
        ? <AuthenticatedPage user={state.user} onLogout={logout} />
        : <LoginPage loading={state.status === 'signing-in'} message={state.message} onSignIn={signIn} />}
    </AuthLayout>
  )
}

export default App
