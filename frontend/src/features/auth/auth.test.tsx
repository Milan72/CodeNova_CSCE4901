import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../app/App'
import { expiredMessage, roleLabels, roles } from './authApi'
import type { Role } from './authApi'

const fetchMock = vi.fn<typeof fetch>()
const email = 'synthetic.user@example.com'
const password = 'short-demo'
const token = 'synthetic-test-token'
const tokenResponse = (expiresIn = 900) => Response.json({
  access_token: token, token_type: 'bearer', expires_in: expiresIn,
})
const profile = (role: Role = 'physician') => ({
  id: 1, email, role, is_active: true,
  created_at: '2030-01-01T00:00:00Z', updated_at: '2030-01-01T00:00:00Z',
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function renderApp() {
  return render(<StrictMode><App /></StrictMode>)
}

function submitCredentials() {
  fireEvent.change(screen.getByLabelText('Work email'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
  fireEvent.submit(screen.getByRole('button', { name: 'Sign in to demo' }).closest('form')!)
}

async function signedIn(role: Role = 'physician') {
  fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(Response.json(profile(role)))
  const view = renderApp()
  submitCredentials()
  await screen.findByRole('heading', { name: 'You’re signed in' })
  return view
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  localStorage.clear()
  sessionStorage.clear()
})

describe('design and form behavior', () => {
  it('renders the S01 structure with no prefilled credentials or fake validation', () => {
    renderApp()
    expect(screen.getByRole('heading', { name: 'Calm, connected clinic operations.' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(screen.getByLabelText('Work email')).toHaveValue('')
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Physician' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Forgot password?' })).toBeDisabled()
    expect(screen.getByText(/password recovery options are not available/)).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('changes only the visual selection when clicking a role', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(screen.getByRole('button', { name: 'Administrator' }))
    expect(screen.getByRole('button', { name: 'Administrator' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Physician' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('supports showing and hiding the password without persisting it', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.type(screen.getByLabelText('Password'), password)
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text')
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password')
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('validates required fields and focuses the first invalid input', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(screen.getByRole('button', { name: 'Sign in to demo' }))
    expect(screen.getByText('Enter your work email.')).toBeVisible()
    expect(screen.getByText('Enter your password.')).toBeVisible()
    expect(screen.getByLabelText('Work email')).toHaveFocus()
    expect(screen.getByLabelText('Work email')).toHaveAttribute('aria-invalid', 'true')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects malformed email without making a request', () => {
    renderApp()
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'not-an-email' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to demo' }))
    expect(screen.getByText('Enter a valid email address.')).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('backend authentication', () => {
  it.each(roles)('uses the backend %s role, regardless of the selected card', async (role) => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(Response.json(profile(role)))
    renderApp()
    await user.click(screen.getByRole('button', { name: role === 'administrator' ? 'Patient' : 'Administrator' }))
    submitCredentials()
    await screen.findByRole('heading', { name: 'You’re signed in' })
    expect(screen.getByText(roleLabels[role], { selector: 'dd' })).toBeVisible()
    expect(screen.getByText(email)).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/login')
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ email, password })
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/me')
    expect(fetchMock.mock.calls[1][1]!.headers).toEqual({ Authorization: `Bearer ${token}` })
    expect(screen.queryByRole('group', { name: 'Role selection (visual only)' })).not.toBeInTheDocument()
  })

  it('keeps loading until /me succeeds and prevents duplicate submissions', async () => {
    const login = deferred<Response>()
    const me = deferred<Response>()
    fetchMock.mockReturnValueOnce(login.promise).mockReturnValueOnce(me.promise)
    renderApp()
    submitCredentials()
    const form = screen.getByRole('button', { name: 'Signing in…' }).closest('form')!
    fireEvent.submit(form)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
    expect(screen.getByLabelText('Work email')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Administrator' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Signing in. Please wait.')
    await act(async () => { login.resolve(tokenResponse()) })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('heading', { name: 'You’re signed in' })).not.toBeInTheDocument()
    await act(async () => { me.resolve(Response.json(profile())) })
    expect(await screen.findByRole('heading', { name: 'You’re signed in' })).toBeVisible()
  })

  it('shows a safe invalid-credentials error and allows retry', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ detail: 'synthetic-sensitive-marker' }, { status: 401 }))
    renderApp()
    submitCredentials()
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.')
    expect(screen.queryByText('synthetic-sensitive-marker')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Sign in to demo' })).toBeEnabled()
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(Response.json(profile()))
    submitCredentials()
    expect(await screen.findByRole('heading', { name: 'You’re signed in' })).toBeVisible()
  })

  it.each([403, 422, 429, 500, 503])('handles HTTP %i without exposing response details', async (status) => {
    fetchMock.mockResolvedValueOnce(Response.json({ detail: 'synthetic-sensitive-marker' }, { status }))
    renderApp()
    submitCredentials()
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(document.body).not.toHaveTextContent('synthetic-sensitive-marker')
    expect(screen.queryByRole('heading', { name: 'You’re signed in' })).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('handles an unavailable backend without logging the raw error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValueOnce(new Error('synthetic-password-or-token-marker'))
    renderApp()
    submitCredentials()
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Code Nova.')
    expect(document.body).not.toHaveTextContent('synthetic-password-or-token-marker')
    expect(log).not.toHaveBeenCalled()
  })

  it('fails closed when /me rejects the new token', async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(new Response(null, { status: 401 }))
    renderApp()
    submitCredentials()
    expect(await screen.findByRole('alert')).toHaveTextContent(expiredMessage)
    expect(screen.queryByRole('heading', { name: 'You’re signed in' })).not.toBeInTheDocument()
  })

  it.each([{ role: 'superuser' }, { is_active: false }, { id: '1' }])('fails closed for an invalid profile %j', async (change) => {
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(Response.json({ ...profile(), ...change }))
    renderApp()
    submitCredentials()
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to verify this account.')
    expect(screen.queryByRole('heading', { name: 'You’re signed in' })).not.toBeInTheDocument()
  })
})

describe('session lifecycle and privacy', () => {
  it('does not read or write browser storage; reloading starts signed out', async () => {
    localStorage.setItem('access_token', 'untrusted-token')
    sessionStorage.setItem('role', 'administrator')
    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const view = await signedIn()
    expect(getItem).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(document.cookie).toBe('')
    view.unmount()
    fetchMock.mockClear()
    renderApp()
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('logs out without making a nonexistent logout API request', async () => {
    const user = userEvent.setup()
    await signedIn()
    await user.click(screen.getByRole('button', { name: 'Log out' }))
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(screen.queryByText(email)).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('expires the session automatically', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce(tokenResponse(3)).mockResolvedValueOnce(Response.json(profile()))
    renderApp()
    await act(async () => { submitCredentials() })
    expect(screen.getByRole('heading', { name: 'You’re signed in' })).toBeVisible()
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent(expiredMessage)
  })

  it('checks the expiry deadline after a suspended tab returns', async () => {
    vi.useFakeTimers()
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(Response.json(profile()))
    renderApp()
    await act(async () => { submitCredentials() })
    vi.setSystemTime(Date.now() + 901_000)
    fireEvent.focus(window)
    expect(screen.getByRole('alert')).toHaveTextContent(expiredMessage)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('clears a session rejected by the backend when the tab regains focus', async () => {
    await signedIn()
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }))
    fireEvent.focus(window)
    expect(await screen.findByRole('alert')).toHaveTextContent(expiredMessage)
    expect(screen.queryByText(email)).not.toBeInTheDocument()
  })

  it('updates the displayed role only from a fresh backend profile', async () => {
    await signedIn('physician')
    fetchMock.mockResolvedValueOnce(Response.json(profile('clinic_staff')))
    fireEvent.focus(window)
    expect(await screen.findByText('Clinic Staff', { selector: 'dd' })).toBeVisible()
  })

  it('does not restore a logged-out session when an old profile request finishes', async () => {
    await signedIn()
    const pending = deferred<Response>()
    fetchMock.mockReturnValueOnce(pending.promise)
    fireEvent.focus(window)
    const signal = fetchMock.mock.calls[2][1]!.signal!
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(signal.aborted).toBe(true)
    await act(async () => { pending.resolve(Response.json(profile('administrator'))) })
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  })

  it('aborts an unfinished login when the app unmounts', async () => {
    const pending = deferred<Response>()
    fetchMock.mockReturnValueOnce(pending.promise)
    const view = renderApp()
    submitCredentials()
    const signal = fetchMock.mock.calls[0][1]!.signal!
    view.unmount()
    expect(signal.aborted).toBe(true)
    renderApp()
    await act(async () => { pending.resolve(tokenResponse()) })
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
