import type { Role } from '../auth/authApi'
import type { AuthenticatedRequest } from '../auth/useAuth'

export interface PatientSummary {
  patient_id: string
  first_name: string
  last_name: string
  date_of_birth: string
  phone_number: string | null
}

export interface PatientPage {
  items: PatientSummary[]
  total: number
  limit: number
  offset: number
}

export interface PatientQuery { q: string; limit: number; offset: number }

export function canViewPatients(role: Role) {
  return role === 'administrator' || role === 'clinic_staff' || role === 'physician'
}

export class PatientApiError extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'PatientApiError'
    this.status = status
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isPatient(value: unknown): value is PatientSummary {
  if (!isRecord(value) || typeof value.patient_id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.patient_id)
      || typeof value.first_name !== 'string' || !value.first_name.trim()
      || typeof value.last_name !== 'string' || !value.last_name.trim()
      || typeof value.date_of_birth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date_of_birth)
      || (value.phone_number !== null && typeof value.phone_number !== 'string')) return false
  const date = new Date(`${value.date_of_birth}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.date_of_birth
    && value.date_of_birth <= new Date().toISOString().slice(0, 10)
}

function parsePage(value: unknown, query: PatientQuery): PatientPage {
  if (!isRecord(value) || !Array.isArray(value.items) || !value.items.every(isPatient)
      || typeof value.total !== 'number' || !Number.isSafeInteger(value.total) || value.total < 0
      || value.limit !== query.limit || value.offset !== query.offset || value.items.length > query.limit
      || (value.items.length === 0 && value.total > query.offset)
      || (value.items.length > 0 && value.total < query.offset + value.items.length)
      || new Set(value.items.map((item) => item.patient_id)).size !== value.items.length) {
    throw new PatientApiError('The server returned an invalid patient directory. Please try again.')
  }
  // Keep only the fields this screen needs; do not retain addresses or contact emails.
  return {
    items: value.items.map(({ patient_id, first_name, last_name, date_of_birth, phone_number }) =>
      ({ patient_id, first_name, last_name, date_of_birth, phone_number })),
    total: value.total, limit: query.limit, offset: query.offset,
  }
}

export async function listPatients(request: AuthenticatedRequest, query: PatientQuery, signal: AbortSignal): Promise<PatientPage> {
  const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) })
  if (query.q) params.set('q', query.q)
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) controller.abort()
  let timedOut = false
  const timeout = window.setTimeout(() => { timedOut = true; controller.abort() }, 15_000)
  try {
    const response = await request(`/api/patients?${params}`, controller.signal)
    if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    if (response.status === 403) throw new PatientApiError('Access denied. Your account cannot view the patient directory.', 403)
    if (response.status === 422) throw new PatientApiError('Check your search text (up to 201 characters), then try again.', 422)
    if (response.status === 429) throw new PatientApiError('Too many requests. Please wait a moment and try again.', 429)
    if (!response.ok) throw new PatientApiError('The patient directory is unavailable right now. Please try again.', response.status)
    let data: unknown
    try { data = await response.json() } catch {
      throw new PatientApiError('The server returned an invalid patient directory. Please try again.')
    }
    if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
    return parsePage(data, query)
  } catch (error) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    if (timedOut) throw new PatientApiError('The patient directory request timed out. Please try again.')
    if (error instanceof PatientApiError) throw error
    throw new PatientApiError('Unable to reach Code Nova. Check your connection and try again.')
  } finally {
    window.clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}
