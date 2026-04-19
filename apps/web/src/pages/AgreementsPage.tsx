import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { StatusBadge } from '../components/data/StatusBadge'
import { Button } from '../components/ui/Button'

export function AgreementsPage() {
  const { api, setError } = useApp()
  const navigate = useNavigate()
  const [agreements, setAgreements] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')

  useEffect(() => {
    setLoading(true)
    api.listAgreements()
      .then((res) => setAgreements(res.items ?? []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  const filtered = agreements.filter((a) => {
    const q = search.toLowerCase()
    const matchSearch = !q ||
      a.agreement_code?.toLowerCase().includes(q) ||
      a.agreement_title?.toLowerCase().includes(q) ||
      a.client_name?.toLowerCase().includes(q)
    const matchStatus = !statusFilter || a.status_code === statusFilter
    const matchType = !typeFilter || a.agreement_type_code === typeFilter
    return matchSearch && matchStatus && matchType
  })

  const statuses = [...new Set(agreements.map((a) => a.status_code).filter(Boolean))]
  const types = [...new Set(agreements.map((a) => a.agreement_type_code).filter(Boolean))]

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">Agreements</h1>
        <Button onClick={() => navigate('/agreements/new')}>+ New Agreement</Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <input
          className="rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground placeholder:text-foreground/50 outline-none focus:border-primary w-64"
          placeholder="Search by code or title…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">All statuses</option>
          {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select
          className="rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
        >
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-foreground/50">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-foreground/50 text-sm">
              {agreements.length === 0 ? 'No agreements yet.' : 'No results match your filters.'}
            </p>
            {agreements.length === 0 && (
              <Button className="mt-4" onClick={() => navigate('/agreements/new')}>Create first agreement</Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-background">
                <tr className="text-left">
                  <th className="px-4 py-3 font-semibold text-foreground">Code</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Title</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Type</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Client</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Status</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Effective From</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Review Due</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Owning Team</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item: any) => (
                  <tr
                    key={item.agreement_id}
                    className="border-b border-border/30 hover:bg-background-elevated transition cursor-pointer"
                    onClick={() => navigate(`/agreements/${item.agreement_id}`)}
                  >
                    <td className="px-4 py-3 font-mono text-xs font-medium text-foreground">{item.agreement_code}</td>
                    <td className="px-4 py-3 text-foreground">{item.agreement_title}</td>
                    <td className="px-4 py-3 text-foreground">{item.agreement_type_code}</td>
                    <td className="px-4 py-3 text-foreground/70">{item.client_name ?? '—'}</td>
                    <td className="px-4 py-3"><StatusBadge status={item.status_code} /></td>
                    <td className="px-4 py-3 text-foreground/70">{item.effective_from ?? '—'}</td>
                    <td className="px-4 py-3 text-foreground/70">{item.review_due_date ?? '—'}</td>
                    <td className="px-4 py-3 text-foreground/70">{item.owning_team_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className="text-primary text-sm hover:underline">View →</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-foreground/40">{filtered.length} of {agreements.length} agreements</p>
    </div>
  )
}
