import { StrictMode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../app/App'
import type { Role } from '../auth/authApi'
import { PatientDirectory } from './PatientDirectory'
import { listPatients } from './patientApi'

const fetchMock = vi.fn<typeof fetch>()
const directoryRequest = vi.fn<(url: URL, options: RequestInit) => Promise<Response>>()
const profile = (role: Role = 'administrator') => ({
  id: 1, email: 'directory-test@example.com', role, is_active: true as const,
  created_at: '2030-01-01T00:00:00Z', updated_at: '2030-01-01T00:00:00Z',
})
const patient = (index = 1) => ({
  patient_id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  first_name: `Synthetic${index}`, last_name: 'DirectoryTest', date_of_birth: '1985-02-03',
  phone_number: '+12025550123' as string | null, contact_email: 'synthetic@example.com', address: 'Synthetic address',
  created_at: '2030-01-01T00:00:00Z', updated_at: '2030-01-01T00:00:00Z',
})

function pageResponse(url: URL, records = [patient()]) {
  const limit = Number(url.searchParams.get('limit'))
  const offset = Number(url.searchParams.get('offset'))
  return Response.json({ items: records.slice(offset, offset + limit), total: records.length, limit, offset })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function signIn(role: Role = 'administrator', strict = false) {
  fetchMock.mockImplementation(async (input, options) => {
    const path = String(input)
    if (path === '/api/auth/login') return Response.json({ access_token: 'synthetic-directory-token', token_type: 'bearer', expires_in: 900 })
    if (path === '/api/auth/me') return Response.json(profile(role))
    return directoryRequest(new URL(path, 'http://localhost'), options!)
  })
  const view = render(strict ? <StrictMode><App /></StrictMode> : <App />)
  fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'directory-test@example.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'synthetic-password' } })
  fireEvent.submit(screen.getByRole('button', { name: 'Sign in to demo' }).closest('form')!)
  await screen.findByRole('heading', { name: 'You’re signed in' })
  return view
}

function openDirectory() { fireEvent.click(screen.getByRole('button', { name: 'Patient Directory' })) }
function search(value: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
}

beforeEach(() => {
  fetchMock.mockReset()
  directoryRequest.mockReset().mockImplementation(async (url) => pageResponse(url))
  vi.stubGlobal('fetch', fetchMock)
})

describe('patient directory permissions and integration', () => {
  it.each(['administrator', 'clinic_staff', 'physician'] as const)('loads authorized records for %s with the in-memory bearer', async (role) => {
    await signIn(role)
    openDirectory()
    expect(await screen.findByText('Synthetic1 DirectoryTest')).toBeVisible()
    const [url, options] = directoryRequest.mock.calls[0]
    expect(url.pathname).toBe('/api/patients')
    expect(url.searchParams.get('limit')).toBe('12')
    expect(url.searchParams.get('offset')).toBe('0')
    expect(options).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer synthetic-directory-token' }, credentials: 'omit', cache: 'no-store', redirect: 'error' })
    expect(screen.getByText(patient().patient_id)).toBeVisible()
    expect(screen.getByText(/Feb 3, 1985/)).toBeVisible()
    expect(screen.getAllByText('Unavailable')).toHaveLength(4)
    expect(screen.queryByText('Synthetic address')).not.toBeInTheDocument()
    if (role === 'physician') {
      expect(screen.getByText(/Read-only access/)).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Register Patient' })).not.toBeInTheDocument()
    } else {
      expect(screen.getByRole('button', { name: 'Register Patient' })).toBeDisabled()
    }
    expect(screen.getByRole('button', { name: 'Status: All' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    expect(screen.getByRole('heading', { name: 'You’re signed in' })).toBeVisible()
    expect(screen.queryByText('Synthetic1 DirectoryTest')).not.toBeInTheDocument()
  })

  it('does not offer or fetch the staff directory for a patient account', async () => {
    await signIn('patient')
    expect(screen.queryByRole('button', { name: 'Patient Directory' })).not.toBeInTheDocument()
    expect(screen.getByText(/not available to patient accounts/)).toBeVisible()
    expect(directoryRequest).not.toHaveBeenCalled()
  })

  it('guards the directory itself against a patient role without making any request', () => {
    const request = vi.fn()
    render(<PatientDirectory user={profile('patient')} request={request} onLogout={vi.fn()} onOverview={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('cannot view the staff patient directory')
    expect(request).not.toHaveBeenCalled()
  })

  it('does not expose the directory to an unauthenticated visitor', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Patient Directory' })).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('handles StrictMode setup/cleanup without showing aborted-request errors', async () => {
    await signIn('physician', true)
    openDirectory()
    expect(await screen.findByText('Synthetic1 DirectoryTest')).toBeVisible()
    expect(directoryRequest.mock.calls[0][1].signal?.aborted).toBe(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('search, pagination, and result states', () => {
  it('submits trimmed, URL-encoded search text without changing browser history; Clear reloads all records', async () => {
    await signIn()
    openDirectory()
    await screen.findByText('Synthetic1 DirectoryTest')
    directoryRequest.mockImplementation(async (url) => pageResponse(url, url.searchParams.has('q') ? [] : [patient()]))
    const oldLocation = window.location.href
    search('  Synthetic & %  ')
    await screen.findByRole('heading', { name: 'No matching patients' })
    const url = directoryRequest.mock.lastCall![0]
    expect(url.searchParams.get('q')).toBe('Synthetic & %')
    expect(url.searchParams.get('offset')).toBe('0')
    expect(window.location.href).toBe(oldLocation)
    expect(screen.queryByText('Synthetic1 DirectoryTest')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(await screen.findByText('Synthetic1 DirectoryTest')).toBeVisible()
    expect(directoryRequest.mock.lastCall![0].searchParams.has('q')).toBe(false)
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('')
  })

  it('supports full patient UUID searches', async () => {
    await signIn()
    openDirectory()
    await screen.findByText('Synthetic1 DirectoryTest')
    search(patient().patient_id)
    await screen.findByText('Synthetic1 DirectoryTest')
    expect(directoryRequest.mock.lastCall![0].searchParams.get('q')).toBe(patient().patient_id)
  })

  it('paginates on the server, preserves search, and resets offset when search or page size changes', async () => {
    const records = Array.from({ length: 25 }, (_, index) => patient(index + 1))
    directoryRequest.mockImplementation(async (url) => pageResponse(url, records))
    await signIn()
    openDirectory()
    await screen.findByText('Showing 1–12 of 25')
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    search('DirectoryTest')
    await screen.findByText('Showing 1–12 of 25')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Showing 13–24 of 25')
    expect(directoryRequest.mock.lastCall![0].searchParams.get('q')).toBe('DirectoryTest')
    expect(directoryRequest.mock.lastCall![0].searchParams.get('offset')).toBe('12')
    expect(screen.queryByText('Synthetic1 DirectoryTest')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Showing 25–25 of 25')
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    await screen.findByText('Showing 13–24 of 25')
    search('Synthetic')
    await screen.findByText('Showing 1–12 of 25')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Showing 13–24 of 25')
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '25' } })
    await screen.findByText('Showing 1–25 of 25')
    expect(directoryRequest.mock.lastCall![0].searchParams.get('limit')).toBe('25')
    expect(directoryRequest.mock.lastCall![0].searchParams.get('offset')).toBe('0')
  })

  it('shows an honest empty directory without fabricated rows', async () => {
    directoryRequest.mockImplementation(async (url) => pageResponse(url, []))
    await signIn()
    openDirectory()
    expect(await screen.findByRole('heading', { name: 'No patients yet' })).toBeVisible()
    expect(screen.getByText('Showing 0–0 of 0')).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('marks an absent phone number as not provided', async () => {
    directoryRequest.mockImplementation(async (url) => pageResponse(url, [{ ...patient(), phone_number: null }]))
    await signIn()
    openDirectory()
    expect(await screen.findByText('Not provided')).toBeVisible()
  })

  it('returns to the last valid page if the total shrinks between requests', async () => {
    directoryRequest.mockImplementation(async (url) => pageResponse(url, Array.from({ length: 13 }, (_, i) => patient(i + 1))))
    await signIn()
    openDirectory()
    await screen.findByText('Showing 1–12 of 13')
    directoryRequest.mockImplementation(async (url) => pageResponse(url))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Showing 1–1 of 1')).toBeVisible()
    expect(directoryRequest.mock.lastCall![0].searchParams.get('offset')).toBe('0')
  })

  it('validates search text before issuing a request', async () => {
    await signIn()
    openDirectory()
    await screen.findByText('Synthetic1 DirectoryTest')
    const count = directoryRequest.mock.calls.length
    search('x'.repeat(202))
    expect(screen.getByRole('alert')).toHaveTextContent('up to 201 characters')
    expect(directoryRequest).toHaveBeenCalledTimes(count)
  })
})

describe('errors and session safety', () => {
  it('clears authentication on 401 and requires a new login', async () => {
    directoryRequest.mockResolvedValue(new Response(null, { status: 401 }))
    await signIn()
    openDirectory()
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('Your session has expired.')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByText('directory-test@example.com')).not.toBeInTheDocument()
  })

  it('shows 403 access denial without logging the user out or exposing stale records', async () => {
    await signIn()
    openDirectory()
    await screen.findByText('Synthetic1 DirectoryTest')
    directoryRequest.mockResolvedValue(Response.json({ detail: 'sensitive-response-marker' }, { status: 403 }))
    search('Different')
    expect(await screen.findByRole('alert')).toHaveTextContent('Access denied.')
    expect(screen.queryByText('Synthetic1 DirectoryTest')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('sensitive-response-marker')
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    expect(screen.getByRole('heading', { name: 'You’re signed in' })).toBeVisible()
  })

  it.each([422, 429, 500, 503])('shows a useful safe error for HTTP %i and supports retry', async (status) => {
    directoryRequest.mockResolvedValue(Response.json({ detail: 'sensitive-response-marker' }, { status }))
    await signIn()
    openDirectory()
    const message = await screen.findByRole('alert')
    expect(message).toHaveTextContent(status === 422 ? 'Check your search text' : status === 429 ? 'Too many requests' : 'unavailable right now')
    expect(document.body).not.toHaveTextContent('sensitive-response-marker')
    directoryRequest.mockImplementation(async (url) => pageResponse(url))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Synthetic1 DirectoryTest')).toBeVisible()
  })

  it('handles network failures without exposing or logging raw errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    directoryRequest.mockRejectedValue(new Error('sensitive-response-marker'))
    await signIn()
    openDirectory()
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Code Nova.')
    expect(document.body).not.toHaveTextContent('sensitive-response-marker')
    expect(log).not.toHaveBeenCalled()
  })

  it('shows loading, aborts superseded requests, and ignores a late 401 from an old search', async () => {
    const pending = deferred<Response>()
    directoryRequest.mockReturnValueOnce(pending.promise)
    await signIn()
    openDirectory()
    expect(screen.getByText('Loading patients…')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    const signal = directoryRequest.mock.calls[0][1].signal!
    search('New search')
    await screen.findByText('Synthetic1 DirectoryTest')
    expect(signal.aborted).toBe(true)
    await act(async () => { pending.resolve(new Response(null, { status: 401 })) })
    expect(screen.getByText('Synthetic1 DirectoryTest')).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).not.toBeInTheDocument()
  })

  it('aborts pending reads on logout and never restores late patient results', async () => {
    const pending = deferred<Response>()
    directoryRequest.mockReturnValueOnce(pending.promise)
    await signIn()
    openDirectory()
    const [url, options] = directoryRequest.mock.calls[0]
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(options.signal?.aborted).toBe(true)
    await act(async () => { pending.resolve(pageResponse(url)) })
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(screen.queryByText('Synthetic1 DirectoryTest')).not.toBeInTheDocument()
  })

  it('removes patient data if a refreshed backend profile changes to the patient role', async () => {
    await signIn()
    openDirectory()
    await screen.findByText('Synthetic1 DirectoryTest')
    fetchMock.mockResolvedValueOnce(Response.json(profile('patient')))
    fireEvent.focus(window)
    expect(await screen.findByText(/not available to patient accounts/)).toBeVisible()
    expect(screen.queryByText('Synthetic1 DirectoryTest')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Patient Directory' })).not.toBeInTheDocument()
  })

  it('does not write patient data, searches, or tokens to browser storage', async () => {
    const write = vi.spyOn(Storage.prototype, 'setItem')
    await signIn()
    openDirectory()
    await screen.findByText('Synthetic1 DirectoryTest')
    search('Synthetic')
    await screen.findByText('Synthetic1 DirectoryTest')
    expect(write).not.toHaveBeenCalled()
    expect(within(screen.getByRole('table')).queryByText('synthetic-directory-token')).not.toBeInTheDocument()
  })
})

describe('patient response boundary', () => {
  it.each([
    { items: [ { ...patient(), date_of_birth: '1985-02-30' } ] },
    { items: [ { ...patient(), patient_id: 'predictable-id' } ] },
    { total: '1' }, { limit: 999 }, { items: [], total: 1 }, { items: [patient(), patient()], total: 2 },
  ])('rejects a malformed page without showing raw data: %j', async (change) => {
    const request = vi.fn().mockResolvedValue(Response.json({ items: [patient()], total: 1, limit: 12, offset: 0, ...change }))
    await expect(listPatients(request, { q: '', limit: 12, offset: 0 }, new AbortController().signal)).rejects.toThrow('invalid patient directory')
  })

  it('drops unused personal fields from the retained response', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ items: [patient()], total: 1, limit: 12, offset: 0 }))
    const result = await listPatients(request, { q: '', limit: 12, offset: 0 }, new AbortController().signal)
    expect(result.items[0]).not.toHaveProperty('contact_email')
    expect(result.items[0]).not.toHaveProperty('address')
  })

  it('times out a stalled request after 15 seconds', async () => {
    vi.useFakeTimers()
    const request = vi.fn((_path: string, signal: AbortSignal) => new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    const result = listPatients(request, { q: '', limit: 12, offset: 0 }, new AbortController().signal)
    const assertion = expect(result).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(15_000)
    await assertion
  })
})
