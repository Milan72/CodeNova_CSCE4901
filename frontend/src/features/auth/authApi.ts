export const roles = ['administrator', 'physician', 'clinic_staff', 'patient'] as const
export type Role = (typeof roles)[number]

export const roleLabels: Record<Role, string> = {
  administrator: 'Administrator',
  physician: 'Physician',
  clinic_staff: 'Clinic Staff',
  patient: 'Patient',
}

export interface CurrentUser {
  id: number
  email: string
  role: Role
  is_active: true
  created_at: string
  updated_at: string
}

interface AccessToken {
  access_token: string
  token_type: 'bearer'
  expires_in: number
}

export const expiredMessage = 'Your session has expired. Please sign in again.'

export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function request(
  path: '/api/auth/login' | '/api/auth/me',
  options: RequestInit,
  signal: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) controller.abort()
  let timedOut = false
  const timeout = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 15_000)

  try {
    const response = await fetch(path, {
      ...options,
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    })
    if (response.status === 401) {
      throw new AuthError(path === '/api/auth/login' ? 'Email or password is incorrect.' : expiredMessage)
    }
    if (response.status === 403) throw new AuthError('This account cannot access the application.')
    if (response.status === 422) throw new AuthError('Check your email and password, then try again.')
    if (response.status === 429) throw new AuthError('Too many sign-in attempts. Please try again shortly.')
    if (!response.ok) throw new AuthError('Sign-in is unavailable right now. Please try again.')
    try {
      const data: unknown = await response.json()
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      return data
    } catch {
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      throw new AuthError('The server returned an invalid sign-in response. Please try again.')
    }
  } catch (error) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    if (timedOut) throw new AuthError('Sign-in timed out. Please try again.')
    if (error instanceof AuthError) throw error
    // Never surface raw responses, exception text, passwords, or tokens.
    throw new AuthError('Unable to reach Code Nova. Check your connection and try again.')
  } finally {
    window.clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

export async function login(email: string, password: string, signal: AbortSignal): Promise<AccessToken> {
  const data = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  }, signal)
  if (!isRecord(data) || typeof data.access_token !== 'string' || !data.access_token
      || data.token_type !== 'bearer' || typeof data.expires_in !== 'number'
      || !Number.isInteger(data.expires_in) || data.expires_in < 1 || data.expires_in > 86_400) {
    throw new AuthError('The server returned an invalid sign-in response. Please try again.')
  }
  return { access_token: data.access_token, token_type: 'bearer', expires_in: data.expires_in }
}

export async function getCurrentUser(token: string, signal: AbortSignal): Promise<CurrentUser> {
  const data = await request('/api/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  }, signal)
  if (!isRecord(data) || typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id < 1
      || typeof data.email !== 'string' || !data.email || data.is_active !== true
      || !roles.includes(data.role as Role)
      || typeof data.created_at !== 'string' || typeof data.updated_at !== 'string') {
    throw new AuthError('Unable to verify this account. Please sign in again.')
  }
  return {
    id: data.id, email: data.email, role: data.role as Role, is_active: true,
    created_at: data.created_at, updated_at: data.updated_at,
  }
}
