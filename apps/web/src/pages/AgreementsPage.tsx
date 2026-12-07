// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../context/useApp'
import { StatusBadge } from '../components/data/StatusBadge'
import { Button } from '../components/ui/Button'
import { isAbortError } from '../lib/api'
import type { CurrentAgreementRow } from '../lib/types'
import { formatDateOnly } from '../lib/format'

const COLUMNS = ['Code', 'Title', 'Type', 'Client', 'Status', 'Effective From', 'Review Due', 'Owning Team']

export function AgreementsPage() {
  const { api, setError } = useApp()
  const navigate = useNavigate()
  const [agreements, setAgreements] = useState<CurrentAgreementRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [showArchived, setShowArchived] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    api.listAgreements(controller.signal, showArchived)
      .then((res) => setAgreements(res.items ?? []))
      .catch((e) => { if (!isAbortError(e)) setError(e.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [api, setError, showArchived])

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

  const statuses = [...new Set(agreements.map((a) => a.status_code).filter((s): s is string => Boolean(s)))]
  const types = [...new Set(agreements.map((a) => a.agreement_type_code).filter(Boolean))]
  const labelVars = Object.fromEntries(COLUMNS.map((label, i) => [`--label-${i + 1}`, `"${label}"`])) as CSSProperties

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">Agreements</h1>
        <Button onClick={() => navigate('/agreements/new')}>+ New Agreement</Button>
      </div>

      <search className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="agreements-search" className="block text-xs font-medium text-foreground">Search</label>
          <input
            id="agreements-search"
            type="search"
            className="mt-1 w-64 rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none placeholder:text-foreground/75 focus:border-primary"
            placeholder="Code, title or client…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="agreements-status" className="block text-xs font-medium text-foreground">Status</label>
          <select
            id="agreements-status"
            className="mt-1 rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            {statuses.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="agreements-type" className="block text-xs font-medium text-foreground">Type</label>
          <select
            id="agreements-type"
            className="mt-1 rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">All types</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <label htmlFor="agreements-show-archived" className="flex items-center gap-2 py-2 text-sm text-foreground">
          <input
            id="agreements-show-archived"
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          Show archived
        </label>
      </search>

      <div className="overflow-hidden rounded-xl border border-border bg-background-panel">
        {loading ? (
          <p role="status" className="p-8 text-center text-sm text-foreground">Loading…</p>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-foreground">
              {agreements.length === 0 ? 'No agreements yet.' : 'No results match your filters.'}
            </p>
            {agreements.length === 0 && (
              <Button className="mt-4" onClick={() => navigate('/agreements/new')}>Create first agreement</Button>
            )}
          </div>
        ) : (
          <div className="table-wrapper" role="region" aria-labelledby="agreements-caption" tabIndex={0}>
            <table className="data-table text-sm" style={labelVars}>
              <caption id="agreements-caption" className="visually-hidden">
                Agreements ({filtered.length} of {agreements.length})
              </caption>
              <thead className="border-b border-border">
                <tr className="text-left">
                  {COLUMNS.map((label) => (
                    <th key={label} scope="col" className="px-4 py-3 font-semibold text-foreground">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={item.agreement_id} className="border-b border-border hover:bg-background-elevated">
                    <th scope="row" className="px-4 py-3 text-left font-mono text-xs font-medium">
                      <Link to={`/agreements/${item.agreement_id}`} className="text-foreground underline underline-offset-2">
                        {item.agreement_code}
                      </Link>
                    </th>
                    <td className="px-4 py-3 text-foreground">{item.agreement_title}</td>
                    <td className="px-4 py-3 text-foreground">{item.agreement_type_code}</td>
                    <td className="px-4 py-3 text-foreground">{item.client_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex flex-wrap gap-1">
                        <StatusBadge status={item.status_code} />
                        {item.archived_at_UTC && <StatusBadge status="ARCHIVED" />}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-foreground">{formatDateOnly(item.effective_from)}</td>
                    <td className="px-4 py-3 font-mono text-foreground">{formatDateOnly(item.review_due_date)}</td>
                    <td className="px-4 py-3 text-foreground">{item.owning_team_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-foreground" aria-live="polite">{filtered.length} of {agreements.length} agreements</p>
    </div>
  )
}
