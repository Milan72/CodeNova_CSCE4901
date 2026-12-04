import { beforeEach, expect, it, vi } from 'vitest'
import { AuthError, login } from './authApi'

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

it('uses the existing JSON contract without cookies, caching, or redirects', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ access_token: 'synthetic', token_type: 'bearer', expires_in: 900 }))
  await login('synthetic@example.com', 'synthetic-password', new AbortController().signal)
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({
    method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'synthetic@example.com', password: 'synthetic-password' }),
  }))
})

it.each([
  {}, { access_token: '', token_type: 'bearer', expires_in: 900 },
  { access_token: 'synthetic', token_type: 'cookie', expires_in: 900 },
  { access_token: 'synthetic', token_type: 'bearer', expires_in: 0 },
  { access_token: 'synthetic', token_type: 'bearer', expires_in: '900' },
])('rejects an unusable token response %j', async (data) => {
  fetchMock.mockResolvedValueOnce(Response.json(data))
  await expect(login('synthetic@example.com', 'synthetic', new AbortController().signal)).rejects.toBeInstanceOf(AuthError)
})

it('rejects malformed response JSON safely', async () => {
  fetchMock.mockResolvedValueOnce(new Response('synthetic-sensitive-marker', { status: 200 }))
  await expect(login('synthetic@example.com', 'synthetic', new AbortController().signal))
    .rejects.toThrow('The server returned an invalid sign-in response.')
})

it('times out stalled requests and returns a safe retry message', async () => {
  vi.useFakeTimers()
  fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  }))
  const result = expect(login('synthetic@example.com', 'synthetic', new AbortController().signal))
    .rejects.toThrow('Sign-in timed out. Please try again.')
  await vi.advanceTimersByTimeAsync(15_000)
  await result
})
