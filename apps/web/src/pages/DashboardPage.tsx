// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp, useBootstrapMaps } from '../context/useApp'
import { StatusBadge } from '../components/data/StatusBadge'
import { CompliancePanel } from '../components/dashboard/CompliancePanel'
import { isAbortError } from '../lib/api'
import type { DashboardReviews } from '../lib/types'
import { formatDateOnly } from '../lib/format'
import { bucketDueReviews, describeDaysUntil, REVIEW_BUCKETS } from '../lib/reviews'

const AGREEMENT_COLUMNS = ['Code', 'Title', 'Type', 'Status', 'Review Due']

export function DashboardPage() {
  const { api, setError } = useApp()
  const [dashboard, setDashboard] = useState<DashboardReviews | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    api.getDashboard(controller.signal)
      .then(setDashboard)
      .catch((e) => { if (!isAbortError(e)) setError(e.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [api, setError])

  const dueReviews = dashboard?.dueReviews ?? []
  const reviewBuckets = bucketDueReviews(dueReviews)
  const pendingApprovals = dashboard?.pendingApprovals ?? []
  const missingAccountable = dashboard?.missingAccountable ?? []
  const agreements = dashboard?.recentAgreements ?? []
  const agreementCount = dashboard?.agreementCount ?? agreements.length

  const { userMap } = useBootstrapMaps()

  if (loading) return <p role="status" className="p-8 text-center text-foreground">Loading…</p>

  const labelVars = Object.fromEntries(AGREEMENT_COLUMNS.map((label, i) => [`--label-${i + 1}`, `"${label}"`])) as CSSProperties

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Reviews overdue or due in 90 days"
          value={dueReviews.length}
          accent={reviewBuckets.overdue.length > 0 ? 'danger' : dueReviews.length > 0 ? 'warning' : 'default'}
        />
        <StatCard label="Pending Approvals" value={pendingApprovals.length} accent={pendingApprovals.length > 0 ? 'warning' : 'default'} />
        <StatCard label="Missing Accountable" value={missingAccountable.length} accent={missingAccountable.length > 0 ? 'danger' : 'default'} />
        <StatCard label="Total Agreements" value={agreementCount} />
      </div>

      <CompliancePanel />

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="due-reviews-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5">
          <h2 id="due-reviews-heading" className="font-semibold text-foreground">Due Reviews</h2>
          {dueReviews.length === 0 ? (
            <p className="text-sm text-foreground">No reviews overdue or due in the next 90 days.</p>
          ) : (
            REVIEW_BUCKETS.map(({ key, label }) => {
              const rows = reviewBuckets[key]
              if (rows.length === 0) return null
              const headingId = `due-reviews-${key}`
              return (
                <div key={key} className="space-y-1">
                  <h3 id={headingId} className="text-sm font-semibold text-foreground">
                    {label} ({rows.length})
                  </h3>
                  <ul aria-labelledby={headingId} className="divide-y divide-border">
                    {rows.map((item) => (
                      <li key={`${item.review_source ?? 'VERSION'}-${item.agreement_id}-${item.agreement_version_id ?? 0}`}>
                        <Link to={`/agreements/${item.agreement_id}`} className="block py-3 text-sm text-foreground hover:underline">
                          <span className="block font-medium">
                            {item.agreement_code}
                            {item.version_number != null && <> · v{item.version_number}</>}
                            {item.agreement_title && <span className="font-normal"> — {item.agreement_title}</span>}
                          </span>
                          <span className="mt-0.5 block text-xs text-foreground">
                            {item.review_source === 'SCHEDULE' ? 'Scheduled review' : 'Version review'}:{' '}
                            <span className="font-mono">{formatDateOnly(item.review_due_date)}</span>
                            <span className="ml-2">({describeDaysUntil(item.days_until_review)})</span>
                            {item.review_owner_team_name && <span className="ml-2">· {item.review_owner_team_name}</span>}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })
          )}
        </section>

        <section aria-labelledby="pending-approvals-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5">
          <h2 id="pending-approvals-heading" className="font-semibold text-foreground">Pending Approvals</h2>
          {pendingApprovals.length === 0 ? (
            <p className="text-sm text-foreground">No pending approvals.</p>
          ) : (
            <ul className="divide-y divide-border">
              {pendingApprovals.map((item) => (
                <li key={item.agreement_approval_id}>
                  <Link to={`/agreements/${item.agreement_id}`} className="block py-3 text-sm text-foreground hover:underline">
                    <span className="block font-medium">{item.agreement_code} · {item.version_title}</span>
                    <span className="mt-0.5 block text-xs text-foreground">
                      Approver: {userMap[item.approver_user_id] ?? `user #${item.approver_user_id}`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="dashboard-agreements-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 id="dashboard-agreements-heading" className="font-semibold text-foreground">Agreements</h2>
            <Link to="/agreements" className="text-sm text-primary hover:underline">View all agreements</Link>
          </div>
          {agreements.length === 0 ? (
            <p className="text-sm text-foreground">
              No agreements yet. <Link to="/agreements/new" className="text-primary underline">Create the first one.</Link>
            </p>
          ) : (
            <div className="table-wrapper" role="region" aria-labelledby="dashboard-agreements-caption" tabIndex={0}>
              <table className="data-table text-sm" style={labelVars}>
                <caption id="dashboard-agreements-caption" className="visually-hidden">Most recent agreements (up to 8)</caption>
                <thead>
                  <tr className="border-b border-border text-left">
                    {AGREEMENT_COLUMNS.map((label) => (
                      <th key={label} scope="col" className="py-2 pr-4 font-semibold text-foreground">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {agreements.map((item) => (
                    <tr key={item.agreement_id} className="hover:bg-background-elevated">
                      <th scope="row" className="py-2 pr-4 text-left font-mono text-xs font-medium">
                        <Link to={`/agreements/${item.agreement_id}`} className="text-foreground underline underline-offset-2">
                          {item.agreement_code}
                        </Link>
                      </th>
                      <td className="py-2 pr-4">{item.agreement_title}</td>
                      <td className="py-2 pr-4">{item.agreement_type_code}</td>
                      <td className="py-2 pr-4"><StatusBadge status={item.status_code} /></td>
                      <td className="py-2 font-mono">{formatDateOnly(item.review_due_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function StatCard({ label, value, accent }: { label: string; value: number; accent?: 'danger' | 'warning' | 'default' }) {
  const accentClass =
    accent === 'danger' ? 'border-danger' :
    accent === 'warning' ? 'border-warning' :
    'border-border'
  return (
    <div className={`rounded-xl border bg-background-panel p-5 ${accentClass}`}>
      <div className="text-3xl font-bold text-foreground">{value}</div>
      <div className="mt-1 text-sm text-foreground">{label}</div>
    </div>
  )
}
