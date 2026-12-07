// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { lazy, Suspense } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { useApp } from './context/useApp'
import { AppShell } from './components/layout/AppShell'

const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const AgreementsPage = lazy(() => import('./pages/AgreementsPage').then((m) => ({ default: m.AgreementsPage })))
const AgreementCreatePage = lazy(() => import('./pages/AgreementCreatePage').then((m) => ({ default: m.AgreementCreatePage })))
const AgreementDetailPage = lazy(() => import('./pages/AgreementDetailPage').then((m) => ({ default: m.AgreementDetailPage })))
const VersionEditorPage = lazy(() => import('./pages/VersionEditorPage').then((m) => ({ default: m.VersionEditorPage })))
const VersionComparePage = lazy(() => import('./pages/VersionComparePage').then((m) => ({ default: m.VersionComparePage })))
const MasterPage = lazy(() => import('./pages/MasterPage').then((m) => ({ default: m.MasterPage })))
const AuditPage = lazy(() => import('./pages/AuditPage').then((m) => ({ default: m.AuditPage })))

/** Guard for signed-in routes: sends visitors to /login and remembers where they were going. */
function RequireAuth() {
  const { token } = useApp()
  const location = useLocation()
  if (!token) return <Navigate to="/login" replace state={{ from: location }} />
  return <Outlet />
}

/** Remount the master page per entity so its form and filter state never leak between entities. */
function MasterRoute() {
  const { entity } = useParams()
  return <MasterPage key={entity} />
}

export function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={<Suspense fallback={<p role="status" className="p-6 text-sm text-foreground">Loading…</p>}><LoginPage /></Suspense>}
      />

      <Route element={<RequireAuth />}>
        {/* One layout route: AppShell stays mounted while pages change. */}
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/agreements" element={<AgreementsPage />} />
          <Route path="/agreements/new" element={<AgreementCreatePage />} />
          <Route path="/agreements/:id" element={<AgreementDetailPage />} />
          <Route path="/agreements/:id/versions/:versionId/edit" element={<VersionEditorPage />} />
          <Route path="/agreements/:id/compare" element={<VersionComparePage />} />
          <Route path="/master/:entity" element={<MasterRoute />} />
          <Route path="/audit" element={<AuditPage />} />
        </Route>
      </Route>

      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )
}
