import { useEffect, useState } from 'react'
import { useApp } from '../context/AppContext'
import { formatLocalDateTime } from '../lib/format'

export function AuditPage() {
  const { api, setError } = useApp()
  const [items, setItems] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => {
    setLoading(true)
    api.getAudit()
      .then((res) => setItems(res.items ?? []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  const filtered = items.filter((item) => {
    if (!search) return true
    const q = search.toLowerCase()
    return (
      String(item.entityType ?? item.tableName ?? item.table_name ?? item.entity_type ?? '').toLowerCase().includes(q) ||
      String(item.action ?? item.actionType ?? item.operationType ?? item.operation_type ?? '').toLowerCase().includes(q) ||
      String(item.entityId ?? item.recordId ?? item.record_id ?? '').toLowerCase().includes(q) ||
      String(item.changedByName ?? item.changed_by_name ?? item.changedByUserId ?? '').toLowerCase().includes(q)
    )
  })

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">Audit Log</h1>
        <span className="text-sm text-foreground/50">{filtered.length} of {items.length} entries</span>
      </div>

      {/* Search */}
      <div>
        <input
          className="rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground placeholder:text-foreground/50 outline-none focus:border-primary w-72"
          placeholder="Filter by table, action, ID or user…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* Table */}
      <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-foreground/50">Loading audit log…</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-foreground/50">
            {items.length === 0 ? 'No audit entries yet.' : 'No entries match your filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-background">
                <tr className="text-left">
                  <th className="px-4 py-3 font-semibold text-foreground w-16">#</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Table</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Record ID</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Action</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Changed by</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Timestamp</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Details</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item: any, i: number) => {
                  const id = item.auditLogId ?? item.audit_log_id ?? item.id ?? i
                  const table = item.entityType ?? item.tableName ?? item.table_name ?? item.entity_type ?? '—'
                  const recordId = item.entityId ?? item.recordId ?? item.record_id ?? item.entity_id ?? '—'
                  const action = item.action ?? item.actionType ?? item.operationType ?? item.operation_type ?? '—'
                  const changedBy = item.changedByName ?? item.changed_by_name ?? (item.changedByUserId ? `User #${item.changedByUserId}` : null) ?? item.changed_by_user_id ?? '—'
                  const timestamp = item.changedAt ?? item.changed_at ?? item.createdAt ?? item.created_at ?? null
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

                  const actionColour =
                    action === 'INSERT' || action === 'CREATE'
                      ? 'text-green-400'
                      : action === 'DELETE' || action === 'ARCHIVE'
                        ? 'text-red-400'
                        : action === 'UPDATE'
                          ? 'text-yellow-400'
                          : action === 'STATUS_CHANGE'
                            ? 'text-blue-400'
                            : action === 'CLONE'
                              ? 'text-purple-400'
                              : action === 'REPLACE'
                                ? 'text-orange-400'
                                : action === 'DECISION'
                                  ? 'text-teal-400'
                                  : 'text-foreground'

                  return (
                    <tr key={id} className="border-b border-border/30 hover:bg-background-elevated transition align-top">
                      <td className="px-4 py-3 text-foreground/40 text-xs font-mono">{id}</td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{table}</td>
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{recordId}</td>
                      <td className={`px-4 py-3 font-semibold text-xs ${actionColour}`}>{action}</td>
                      <td className="px-4 py-3 text-foreground">{changedBy}</td>
                      <td className="px-4 py-3 text-foreground/70 whitespace-nowrap text-xs">
                        {timestamp ? formatLocalDateTime(timestamp) : '—'}
                      </td>
                      <td className="px-4 py-3 max-w-sm">
                        {hasOld || hasNew ? (
                          <div className="space-y-1.5">
                            {hasOld && (
                              <div className="flex flex-wrap items-center gap-1">
                                {hasNew && (
                                  <span className="text-xs text-foreground/30 font-medium w-10 shrink-0">Before</span>
                                )}
                                {beforeEntries.slice(0, 4).map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-mono bg-red-950/40 border border-red-900/40"
                                  >
                                    <span className="text-foreground/40">{k}</span>
                                    <span className="text-foreground/25">=</span>
                                    <span className="text-red-300/80">{v}</span>
                                  </span>
                                ))}
                                {beforeEntries.length > 4 && (
                                  <span className="text-xs text-foreground/30">+{beforeEntries.length - 4}</span>
                                )}
                              </div>
                            )}
                            {hasNew && (
                              <div className="flex flex-wrap items-center gap-1">
                                {hasOld && (
                                  <span className="text-xs text-foreground/30 font-medium w-10 shrink-0">After</span>
                                )}
                                {afterEntries.slice(0, 4).map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-mono bg-background border border-border"
                                  >
                                    <span className="text-foreground/40">{k}</span>
                                    <span className="text-foreground/25">=</span>
                                    <span className="text-foreground/80">{v}</span>
                                  </span>
                                ))}
                                {afterEntries.length > 4 && (
                                  <span className="text-xs text-foreground/30">+{afterEntries.length - 4}</span>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-foreground/30">—</span>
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
