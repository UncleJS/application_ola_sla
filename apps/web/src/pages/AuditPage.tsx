// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useEffect, useState } from 'react'
import { useApp } from '../context/useApp'
import { isAbortError } from '../lib/api'
import type { AuditRow } from '../lib/types'
import { formatLocalDateTime } from '../lib/format'

/** Action markers use theme tokens on the border/fill; the text itself always stays text-foreground. */
/** First non-empty value among `keys`, as text (audit field names differ between API versions). */
function pick(item: AuditRow, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = item[key]
    if (value != null && value !== '') return String(value)
  }
  return null
}

function actionTone(action: string) {
  switch (action) {
    case 'INSERT':
    case 'CREATE':
    case 'RESTORE':
      return 'border-primary bg-primary/10'
    case 'DELETE':
    case 'ARCHIVE':
      return 'border-danger bg-danger/10'
    case 'UPDATE':
    case 'REPLACE':
      return 'border-warning bg-warning/10'
    case 'STATUS_CHANGE':
    case 'DECISION':
    case 'CLONE':
      return 'border-info bg-info/10'
    default:
      return 'border-border bg-background-elevated'
  }
}

const AUDIT_LABELS = {
  '--label-2': '"Table"',
  '--label-3': '"Record ID"',
  '--label-4': '"Action"',
  '--label-5': '"Changed by"',
  '--label-6': '"Timestamp"',
  '--label-7': '"Details"',
} as Record<string, string>

export function AuditPage() {
  const { api, setError } = useApp()
  const [items, setItems] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    api.getAudit(controller.signal)
      .then((res) => setItems(res.items ?? []))
      .catch((e) => { if (!isAbortError(e)) setError((e as Error).message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [api, setError])

  const filtered = items.filter((item) => {
    if (!search) return true
    const q = search.toLowerCase()
    return [
      pick(item, 'entityType', 'tableName', 'table_name', 'entity_type'),
      pick(item, 'action', 'actionType', 'operationType', 'operation_type'),
      pick(item, 'entityId', 'recordId', 'record_id'),
      pick(item, 'changedByName', 'changed_by_name', 'changedByUserId'),
    ].some((value) => value?.toLowerCase().includes(q))
  })

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">Audit Log</h1>
        <p className="text-sm text-foreground" aria-live="polite">{filtered.length} of {items.length} entries</p>
      </div>

      <search>
        <label htmlFor="audit-filter" className="mb-1 block text-sm text-foreground">Filter entries</label>
        <input
          id="audit-filter"
          type="search"
          className="w-72 max-w-full rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none placeholder:text-foreground focus:border-primary"
          placeholder="Table, action, ID or user…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </search>

      {/* Table */}
      <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
        {loading ? (
          <p role="status" className="p-8 text-center text-sm text-foreground">Loading audit log…</p>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-foreground">
            {items.length === 0 ? 'No audit entries yet.' : 'No entries match your filter.'}
          </div>
        ) : (
          <div className="table-wrapper" role="region" aria-labelledby="audit-caption" tabIndex={0}>
            <table className="data-table text-sm">
              <caption id="audit-caption" className="visually-hidden">Audit log entries, newest first</caption>
              <thead className="border-b border-border">
                <tr className="text-left">
                  <th scope="col" className="w-16 px-4 py-3 font-semibold text-foreground">#</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-foreground">Table</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-foreground">Record ID</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-foreground">Action</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-foreground">Changed by</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-foreground">Timestamp</th>
                  <th scope="col" className="px-4 py-3 font-semibold text-foreground">Details</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item, i) => {
                  const id = pick(item, 'auditLogId', 'audit_log_id', 'id') ?? String(i)
                  const table = pick(item, 'entityType', 'tableName', 'table_name', 'entity_type') ?? '—'
                  const recordId = pick(item, 'entityId', 'recordId', 'record_id', 'entity_id') ?? '—'
                  const action = pick(item, 'action', 'actionType', 'operationType', 'operation_type') ?? '—'
                  const changedByUserId = pick(item, 'changedByUserId', 'changed_by_user_id')
                  const changedBy = pick(item, 'changedByName', 'changed_by_name') ?? (changedByUserId ? `User #${changedByUserId}` : '—')
                  const timestamp = pick(item, 'changedAt', 'changed_at', 'createdAt', 'created_at')
                  const rawDetails = item.details ?? item.newData ?? item.payload ?? item.newValues ?? item.new_values ?? null
                  const rawOldData = item.oldData ?? null

                  // Parse JSON strings (MariaDB JSON columns arrive as strings)
                  let parsedDetails: unknown = rawDetails
                  if (typeof rawDetails === 'string') {
                    try { parsedDetails = JSON.parse(rawDetails) } catch { /* keep as string */ }
                  }
                  let parsedOldData: unknown = rawOldData
                  if (typeof rawOldData === 'string') {
                    try { parsedOldData = JSON.parse(rawOldData) } catch { /* keep as string */ }
                  }

                  function toPills(data: unknown): [string, string][] {
                    if (!data || typeof data !== 'object' || Array.isArray(data)) return []
                    return Object.entries(data as Record<string, unknown>)
                      .filter(([, v]) => v !== null && v !== undefined && v !== '')
                      .map(([k, v]): [string, string] => [k, String(v ?? '').slice(0, 40)])
                  }

                  const afterEntries = toPills(parsedDetails)
                  const beforeEntries = toPills(parsedOldData)
                  const hasOld = beforeEntries.length > 0
                  const hasNew = afterEntries.length > 0

                  return (
                    <tr key={id} style={AUDIT_LABELS} className="border-b border-border align-top hover:bg-background-elevated">
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{id}</td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{table}</td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{recordId}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-block rounded border px-1.5 py-0.5 text-xs font-semibold text-foreground ${actionTone(action)}`}>{action}</span>
                      </td>
                      <td className="px-4 py-3 text-foreground">{changedBy}</td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-foreground">
                        {timestamp ? formatLocalDateTime(timestamp) : '—'}
                      </td>
                      <td className="px-4 py-3 max-w-sm">
                        {hasOld || hasNew ? (
                          <div className="space-y-1.5">
                            {hasOld && (
                              <div className="flex flex-wrap items-center gap-1">
                                {hasNew && (
                                  <span className="text-xs text-foreground font-medium w-10 shrink-0">Before</span>
                                )}
                                {beforeEntries.slice(0, 4).map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-mono border border-danger bg-danger/10"
                                  >
                                    <span className="text-foreground">{k}</span>
                                    <span className="text-foreground">=</span>
                                    <span className="text-foreground">{v}</span>
                                  </span>
                                ))}
                                {beforeEntries.length > 4 && (
                                  <span className="text-xs text-foreground">+{beforeEntries.length - 4}</span>
                                )}
                              </div>
                            )}
                            {hasNew && (
                              <div className="flex flex-wrap items-center gap-1">
                                {hasOld && (
                                  <span className="text-xs text-foreground font-medium w-10 shrink-0">After</span>
                                )}
                                {afterEntries.slice(0, 4).map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-mono bg-background border border-border"
                                  >
                                    <span className="text-foreground">{k}</span>
                                    <span className="text-foreground">=</span>
                                    <span className="text-foreground">{v}</span>
                                  </span>
                                ))}
                                {afterEntries.length > 4 && (
                                  <span className="text-xs text-foreground">+{afterEntries.length - 4}</span>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
