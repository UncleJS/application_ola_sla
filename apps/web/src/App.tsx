import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useApp } from './context/AppContext'
import { AppShell } from './components/layout/AppShell'
import { LoginPage } from './pages/LoginPage'
import { DashboardPage } from './pages/DashboardPage'
import { AgreementsPage } from './pages/AgreementsPage'
import { AgreementCreatePage } from './pages/AgreementCreatePage'
import { AgreementDetailPage } from './pages/AgreementDetailPage'
import { VersionEditorPage } from './pages/VersionEditorPage'
import { MasterPage } from './pages/MasterPage'
import { AuditPage } from './pages/AuditPage'

function ProtectedLayout({ children }: { children: ReactNode }) {
  const { token } = useApp()
  if (!token) return <Navigate to="/login" replace />
  return <AppShell>{children}</AppShell>
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        path="/dashboard"
        element={<ProtectedLayout><DashboardPage /></ProtectedLayout>}
      />
      <Route
        path="/agreements"
        element={<ProtectedLayout><AgreementsPage /></ProtectedLayout>}
      />
      <Route
        path="/agreements/new"
        element={<ProtectedLayout><AgreementCreatePage /></ProtectedLayout>}
      />
      <Route
        path="/agreements/:id"
        element={<ProtectedLayout><AgreementDetailPage /></ProtectedLayout>}
      />
      <Route
        path="/agreements/:id/versions/:versionId/edit"
        element={<ProtectedLayout><VersionEditorPage /></ProtectedLayout>}
      />
      <Route
        path="/master/organisations"
        element={<Navigate to="/master/customers" replace />}
      />
      <Route
        path="/master/:entity"
        element={<ProtectedLayout><MasterPage /></ProtectedLayout>}
      />
      <Route
        path="/audit"
        element={<ProtectedLayout><AuditPage /></ProtectedLayout>}
      />

      {/* Catch-all: redirect to dashboard */}
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )
}
