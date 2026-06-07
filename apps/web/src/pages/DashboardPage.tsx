import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp, useBootstrapMaps } from '../context/AppContext'
import { StatusBadge } from '../components/data/StatusBadge'
import { formatLocalDateTime } from '../lib/format'

export function DashboardPage() {
  const { api, bootstrap, setError } = useApp()
  const navigate = useNavigate()
  const [dashboard, setDashboard] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.getDashboard()
      .then(setDashboard)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  const dueReviews: any[] = dashboard?.dueReviews ?? []
  const pendingApprovals: any[] = dashboard?.pendingApprovals ?? []
  const missingAccountable: any[] = bootstrap?.dashboards?.missingAccountable ?? []
  const recentlySuperseded: any[] = dashboard?.recentlySuperseded ?? []
  const agreements: any[] = bootstrap?.dashboards?.agreements ?? []

  const { userMap } = useBootstrapMaps()

  if (loading) return <div className="p-8 text-center text-foreground/50">Loading…</div>

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
      </div>

      {/* Stat cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Due Reviews" value={dueReviews.length} accent={dueReviews.length > 0 ? 'amber' : 'default'} />
        <StatCard label="Pending Approvals" value={pendingApprovals.length} accent={pendingApprovals.length > 0 ? 'amber' : 'default'} />
        <StatCard label="Missing Accountable" value={missingAccountable.length} accent={missingAccountable.length > 0 ? 'red' : 'default'} />
        <StatCard label="Total Agreements" value={agreements.length} />
      </div>

      {/* Two-column tables */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Due reviews */}
        <section className="rounded-xl border border-border bg-background-panel p-5 space-y-3">
          <h2 className="font-semibold text-foreground">Due Reviews</h2>
          {dueReviews.length === 0 ? (
            <p className="text-sm text-foreground/50">No upcoming reviews.</p>
          ) : (
            <div className="divide-y divide-border">
              {dueReviews.map((item: any) => (
                <button
                  key={item.agreement_version_id}
                  type="button"
                  className="w-full text-left py-3 text-sm text-foreground hover:text-primary transition"
                  onClick={() => navigate(`/agreements/${item.agreement_id}`)}
                >
                  <div className="font-medium">{item.agreement_code} · v{item.version_number}</div>
                  <div className="text-foreground/70 text-xs mt-0.5">
                    Review due: {item.review_due_date ?? '—'}
                    {item.days_until_review != null && <span className="ml-2">({item.days_until_review} days)</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Pending approvals */}
        <section className="rounded-xl border border-border bg-background-panel p-5 space-y-3">
          <h2 className="font-semibold text-foreground">Pending Approvals</h2>
          {pendingApprovals.length === 0 ? (
            <p className="text-sm text-foreground/50">No pending approvals.</p>
          ) : (
            <div className="divide-y divide-border">
              {pendingApprovals.map((item: any) => (
                <button
                  key={item.agreement_approval_id}
                  type="button"
                  className="w-full text-left py-3 text-sm text-foreground hover:text-primary transition"
                  onClick={() => navigate(`/agreements/${item.agreement_id}`)}
                >
                  <div className="font-medium">{item.agreement_code} · {item.version_title}</div>
                  <div className="text-foreground/70 text-xs mt-0.5">
                    Approver: {userMap[item.approver_user_id] ?? `user #${item.approver_user_id}`}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Agreements list */}
        <section className="rounded-xl border border-border bg-background-panel p-5 space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-foreground">Agreements</h2>
            <button
              type="button"
              className="text-sm text-primary hover:underline"
              onClick={() => navigate('/agreements')}
            >
              View all →
            </button>
          </div>
          {agreements.length === 0 ? (
            <p className="text-sm text-foreground/50">No agreements yet. <button onClick={() => navigate('/agreements/new')} className="text-primary hover:underline">Create the first one.</button></p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className="pb-2 pr-4 font-semibold text-foreground">Code</th>
                    <th className="pb-2 pr-4 font-semibold text-foreground">Title</th>
                    <th className="pb-2 pr-4 font-semibold text-foreground">Type</th>
                    <th className="pb-2 pr-4 font-semibold text-foreground">Status</th>
                    <th className="pb-2 font-semibold text-foreground">Review Due</th>
                  </tr>
                </thead>
                <tbody>
                  {agreements.slice(0, 8).map((item: any) => (
                    <tr
                      key={item.agreement_id}
                      className="border-b border-border/40 hover:bg-background-elevated cursor-pointer transition"
                      onClick={() => navigate(`/agreements/${item.agreement_id}`)}
                    >
                      <td className="py-2 pr-4 font-mono text-xs font-medium">{item.agreement_code}</td>
                      <td className="py-2 pr-4">{item.agreement_title}</td>
                      <td className="py-2 pr-4">{item.agreement_type_code}</td>
                      <td className="py-2 pr-4"><StatusBadge status={item.status_code} /></td>
                      <td className="py-2 text-foreground/70">{item.review_due_date ?? '—'}</td>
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

function StatCard({ label, value, accent }: { label: string; value: number; accent?: 'red' | 'amber' | 'default' }) {
  const accentClass =
    accent === 'red' ? 'border-red-700/60' :
    accent === 'amber' ? 'border-amber-700/60' :
    'border-border'
  return (
    <div className={`rounded-xl border bg-background-panel p-5 ${accentClass}`}>
      <div className="text-3xl font-bold text-foreground">{value}</div>
      <div className="mt-1 text-sm text-foreground/70">{label}</div>
    </div>
  )
}
