import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { AuthIcon } from '../auth/AuthIcon'
import { roleLabels } from '../auth/authApi'
import type { CurrentUser } from '../auth/authApi'
import type { AuthenticatedRequest } from '../auth/useAuth'
import { DirectoryIcon } from './DirectoryIcon'
import { canViewPatients, listPatients, PatientApiError } from './patientApi'
import type { PatientPage, PatientQuery } from './patientApi'
import './patients.css'

interface Props {
  user: CurrentUser
  request: AuthenticatedRequest
  onOverview: () => void
  onLogout: () => void
}

type Result = { query: PatientQuery; page: PatientPage; error?: never }
  | { query: PatientQuery; page?: never; error: PatientApiError }

const dateFormat = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })

function birthDateAndAge(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  const today = new Date()
  const birthdayPending = today.getUTCMonth() < date.getUTCMonth()
    || (today.getUTCMonth() === date.getUTCMonth() && today.getUTCDate() < date.getUTCDate())
  const age = today.getUTCFullYear() - date.getUTCFullYear() - Number(birthdayPending)
  return `${dateFormat.format(date)} · ${age}`
}

export function PatientDirectory(props: Props) {
  // Guard the screen as well as navigation. The server remains authoritative.
  if (!canViewPatients(props.user.role)) {
    return <main className="directory-denied"><h1>Access denied</h1>
      <p role="alert">Your account cannot view the staff patient directory.</p>
      <button type="button" onClick={props.onOverview}>Return to overview</button></main>
  }
  return <AuthorizedDirectory {...props} />
}

function AuthorizedDirectory({ user, request, onOverview, onLogout }: Props) {
  const [draft, setDraft] = useState('')
  const [validation, setValidation] = useState('')
  const [query, setQuery] = useState<PatientQuery>({ q: '', limit: 12, offset: 0 })
  const [result, setResult] = useState<Result | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLElement>(null)
  const current = result?.query === query ? result : null
  const loading = current === null
  const page = current?.page
  const error = current?.error

  useEffect(() => { content.current?.focus() }, [])

  useEffect(() => {
    const controller = new AbortController()
    void listPatients(request, query, controller.signal).then((data) => {
      if (controller.signal.aborted) return
      // A deletion/search change elsewhere may make the requested page disappear.
      if (query.offset > 0 && data.items.length === 0 && query.offset >= data.total) {
        setQuery({ ...query, offset: Math.floor(Math.max(0, data.total - 1) / query.limit) * query.limit })
      } else {
        setResult({ query, page: data })
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        setResult({ query, error: failure instanceof PatientApiError ? failure
          : new PatientApiError('Unable to load the patient directory. Please try again.') })
      }
    })
    return () => controller.abort()
  }, [query, request])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const q = draft.trim()
    if (q.length > 201 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(q)) {
      setValidation('Use up to 201 characters without control characters.')
      searchInput.current?.focus()
      return
    }
    setValidation('')
    setQuery({ q, limit: query.limit, offset: 0 })
  }

  function clearSearch() {
    setDraft('')
    setValidation('')
    setQuery({ q: '', limit: query.limit, offset: 0 })
    searchInput.current?.focus()
  }

  const pageNumber = Math.floor(query.offset / query.limit) + 1
  const pageCount = page ? Math.max(1, Math.ceil(page.total / page.limit)) : null

  return (
    <div className="directory-layout">
      <a className="directory-skip" href="#patient-content">Skip to patient directory</a>
      <aside className="directory-sidebar" aria-label="Clinical workspace">
        <div className="directory-brand"><span aria-hidden="true">CN</span>
          <div><strong>Code Nova</strong><small>Clinical Management</small></div>
        </div>
        <p className="workspace-label">Clinical workspace</p>
        <span className="workspace-tag"><span aria-hidden="true">○</span> Patients</span>
        <nav aria-label="Workspace navigation">
          <button type="button" onClick={onOverview}>Overview</button>
          <button type="button" disabled title="Appointment screens are not available yet">Appointments</button>
          <button type="button" aria-current="page">Patients</button>
          {['Encounters', 'Prescriptions', 'Clinical Documents', 'Messages', 'Notifications'].map((name) =>
            <button type="button" key={name} disabled title="Not available yet">{name}</button>)}
        </nav>
        <p className="directory-footnote">Prototype · use synthetic data only</p>
      </aside>

      <div className="directory-workspace">
        <header className="directory-topbar">
          <div className="global-search" title="Global search is not available yet"><DirectoryIcon name="search" />
            <input aria-label="Global search (not available yet)" placeholder="Search patients, appointments, invoices…" disabled />
          </div>
          <div className="directory-account">
            <button className="notification-button" type="button" disabled aria-label="Notifications (not available yet)"><DirectoryIcon name="bell" /></button>
            <span className="account-avatar" aria-hidden="true">{user.email.slice(0, 2).toUpperCase()}</span>
            <span>{roleLabels[user.role]}</span>
            <button className="directory-button" type="button" onClick={onLogout}>Log out</button>
          </div>
        </header>

        <main ref={content} className="directory-content" id="patient-content" tabIndex={-1}>
          <div className="directory-heading">
            <div><h1>Patients</h1><p>Authorized directory{page ? ` · ${page.total} ${page.total === 1 ? 'record' : 'records'}${query.q ? ' matching search' : ''}` : ''}
              {user.role === 'physician' ? ' · Read-only access' : ''}</p></div>
            {user.role !== 'physician' && <button type="button" className="directory-button directory-primary" disabled
              title="Patient registration is not available yet" aria-describedby="directory-limitations">
              <DirectoryIcon name="add" />Register Patient
            </button>}
          </div>

          <p className="directory-notice"><AuthIcon name="info" /><span>Development workspace · Use synthetic data only.</span></p>

          <div className="directory-toolbar">
            <form className="patient-search" onSubmit={search} noValidate>
              <label htmlFor="patient-search">Search</label>
              <div><input ref={searchInput} id="patient-search" type="search" value={draft}
                onChange={(event) => setDraft(event.target.value)} placeholder="Name or full patient ID…" maxLength={201}
                autoComplete="off" aria-describedby={validation ? 'search-validation' : 'directory-limitations'} aria-invalid={Boolean(validation)} />
                <button className="directory-button" type="submit">Search</button>
                {(draft || query.q) && <button className="directory-button" type="button" onClick={clearSearch}>Clear</button>}
              </div>
            </form>
            <div className="directory-filters" aria-label="Unavailable directory filters">
              <button className="directory-button" type="button" disabled title="Patient status is not available">Status: All</button>
              <button className="directory-button" type="button" disabled title="Assigned physician is not available">Physician: All</button>
              <button className="directory-button" type="button" disabled title="Results are sorted by last name, first name, and ID">Sort</button>
            </div>
          </div>
          {validation && <p className="directory-validation" id="search-validation" role="alert">{validation}</p>}
          <p className="directory-limitations" id="directory-limitations">Search by name or full patient ID; sorted by last name. Sex, assigned physician, last visit, and record status are unavailable.
            {user.role !== 'physician' ? ' Registration is not available yet.' : ''}</p>

          <section className="directory-results" aria-label="Patient results" aria-busy={loading}>
            {loading && <div className="directory-state" role="status">Loading patients…</div>}
            {error && <div className="directory-state directory-error"><p role="alert">{error.message}</p>
              {error.status !== 403 && <button type="button" className="directory-button" onClick={() => setQuery({ ...query })}>Try again</button>}
            </div>}
            {page?.items.length === 0 && <div className="directory-state" role="status">
              <h2>{query.q ? 'No matching patients' : 'No patients yet'}</h2>
              <p>{query.q ? 'Try a different name or the full patient ID.' : 'Patient records will appear here when they are available.'}</p>
            </div>}
            {page && page.items.length > 0 && <div className="patient-table-scroll" role="region" aria-label="Patient directory table" tabIndex={0}>
              <table className="patient-table">
                <caption className="visually-hidden">Patient directory. Unsupported fields are marked Unavailable.</caption>
                <thead><tr>{['Patient ID', 'Name', 'DOB / Age', 'Sex', 'Phone', 'Physician', 'Last visit', 'Status'].map((heading) =>
                  <th key={heading} scope="col">{heading}</th>)}</tr></thead>
                <tbody>{page.items.map((patient) => <tr key={patient.patient_id}>
                  <th scope="row" className="patient-id">{patient.patient_id}</th>
                  <td className="patient-name">{patient.first_name} {patient.last_name}</td>
                  <td className="patient-birth-date">{birthDateAndAge(patient.date_of_birth)}</td>
                  <td className="unavailable">Unavailable</td>
                  <td>{patient.phone_number || 'Not provided'}</td>
                  <td className="unavailable">Unavailable</td><td className="unavailable">Unavailable</td><td className="unavailable">Unavailable</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </section>

          <footer className="directory-pagination">
            <p role="status">{page ? `Showing ${page.total === 0 ? 0 : page.offset + 1}–${page.offset + page.items.length} of ${page.total}` : loading ? 'Fetching results…' : 'Results unavailable'}</p>
            <div>
              <label>Rows per page<select value={query.limit} onChange={(event) => setQuery({ ...query, limit: Number(event.target.value), offset: 0 })}>
                <option value={12}>12</option><option value={25}>25</option><option value={50}>50</option>
              </select></label>
              <button className="directory-button" type="button" disabled={loading || !page || query.offset === 0}
                onClick={() => setQuery({ ...query, offset: Math.max(0, query.offset - query.limit) })}>Previous</button>
              <span className="page-indicator"><DirectoryIcon name="list" />Page {pageNumber}{pageCount !== null ? ` of ${pageCount}` : ''}</span>
              <button className="directory-button" type="button" disabled={loading || !page || query.offset + query.limit >= page.total || query.offset + query.limit > 1_000_000}
                onClick={() => setQuery({ ...query, offset: query.offset + query.limit })}>Next</button>
            </div>
          </footer>
        </main>
      </div>
    </div>
  )
}
