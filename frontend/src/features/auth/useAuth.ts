import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthError, expiredMessage, getCurrentUser, login } from './authApi'
import type { CurrentUser } from './authApi'

type AuthState =
  | { status: 'signed-out'; message: string | null }
  | { status: 'signing-in'; message: null }
  | { status: 'authenticated'; user: CurrentUser }

interface Session {
  token: string
  expiresAt: number
}

export function useAuth() {
  const [state, setState] = useState<AuthState>({ status: 'signed-out', message: null })
  // Private to this mounted app. Never written to browser storage, cookies, or URLs.
  const session = useRef<Session | null>(null)
  const pending = useRef<AbortController | null>(null)
  const checking = useRef<AbortController | null>(null)
  const expiryTimer = useRef<number | undefined>(undefined)
  const generation = useRef(0)

  const clearSession = useCallback((message: string | null = null) => {
    generation.current += 1
    pending.current?.abort()
    pending.current = null
    checking.current?.abort()
    checking.current = null
    session.current = null
    window.clearTimeout(expiryTimer.current)
    expiryTimer.current = undefined
    setState({ status: 'signed-out', message })
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    const attempt = ++generation.current
    const startedAt = Date.now()
    setState({ status: 'signing-in', message: null })
    try {
      const token = await login(email, password, controller.signal)
      if (controller.signal.aborted || generation.current !== attempt) return
      // Conservative deadline includes request time and JWT's second precision.
      const expiresAt = startedAt + token.expires_in * 1000 - 1000
      const user = await getCurrentUser(token.access_token, controller.signal)
      if (controller.signal.aborted || generation.current !== attempt) return
      if (Date.now() >= expiresAt) {
        clearSession(expiredMessage)
        return
      }
      session.current = { token: token.access_token, expiresAt }
      setState({ status: 'authenticated', user })
      expiryTimer.current = window.setTimeout(() => clearSession(expiredMessage), expiresAt - Date.now())
    } catch (error) {
      if (!controller.signal.aborted && generation.current === attempt) {
        clearSession(error instanceof AuthError ? error.message : 'Unable to sign in. Please try again.')
      }
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }, [clearSession])

  useEffect(() => {
    const verifySession = async () => {
      const current = session.current
      if (!current || document.visibilityState === 'hidden') return
      // Sleeping/background tabs can delay timers; check the absolute deadline.
      if (Date.now() >= current.expiresAt) {
        clearSession(expiredMessage)
        return
      }
      if (checking.current) return
      const controller = new AbortController()
      checking.current = controller
      const attempt = generation.current
      try {
        const user = await getCurrentUser(current.token, controller.signal)
        if (!controller.signal.aborted && generation.current === attempt) {
          setState({ status: 'authenticated', user })
        }
      } catch (error) {
        if (!controller.signal.aborted && generation.current === attempt) {
          clearSession(error instanceof AuthError ? error.message : 'Please sign in again to verify your session.')
        }
      } finally {
        if (checking.current === controller) checking.current = null
      }
    }
    window.addEventListener('focus', verifySession)
    window.addEventListener('pageshow', verifySession)
    document.addEventListener('visibilitychange', verifySession)
    return () => {
      window.removeEventListener('focus', verifySession)
      window.removeEventListener('pageshow', verifySession)
      document.removeEventListener('visibilitychange', verifySession)
      generation.current += 1
      pending.current?.abort()
      checking.current?.abort()
      pending.current = null
      checking.current = null
      session.current = null
      window.clearTimeout(expiryTimer.current)
    }
  }, [clearSession])

  return { state, signIn, logout: () => clearSession() }
}
