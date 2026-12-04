import { useState } from 'react'
import { AuthLayout } from '../features/auth/AuthLayout'
import { AuthenticatedPage } from '../features/auth/AuthenticatedPage'
import type { CurrentUser } from '../features/auth/authApi'
import type { AuthenticatedRequest } from '../features/auth/useAuth'
import { PatientDirectory } from '../features/patients/PatientDirectory'
import { canViewPatients } from '../features/patients/patientApi'

export function AuthenticatedWorkspace({ user, request, onLogout }: {
  user: CurrentUser; request: AuthenticatedRequest; onLogout: () => void
}) {
  const [page, setPage] = useState<'overview' | 'patients'>('overview')
  const permitted = canViewPatients(user.role)

  if (page === 'patients' && permitted) {
    return <PatientDirectory user={user} request={request} onOverview={() => setPage('overview')} onLogout={onLogout} />
  }
  return <AuthLayout><AuthenticatedPage user={user} onLogout={onLogout}
    onOpenPatients={permitted ? () => setPage('patients') : undefined} /></AuthLayout>
}
