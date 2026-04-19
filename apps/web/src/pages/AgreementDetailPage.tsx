import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { StatusBadge } from '../components/data/StatusBadge'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'
import { formatLocalDateTime } from '../lib/format'

export function AgreementDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { api, bootstrap, setError, reloadBootstrap } = useApp()
  const navigate = useNavigate()
  const [agreement, setAgreement] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [cloneConfirm, setCloneConfirm] = useState(false)

  const userMap = Object.fromEntries(
    (bootstrap?.masterData?.users ?? []).map((u: any) => [u.userAccountId, u.fullName])
  )
  const teamMap = Object.fromEntries(
    (bootstrap?.masterData?.internalTeams ?? []).map((t: any) => [t.internalTeamId, t.teamName])
  )
  const clientMap = Object.fromEntries(
    (bootstrap?.masterData?.clients ?? []).map((c: any) => [c.clientId, c.clientName])
  )
  const supplierMap = Object.fromEntries(
    (bootstrap?.masterData?.suppliers ?? []).map((s: any) => [s.supplierId, s.supplierName])
  )

  async function loadAgreement() {
    if (!id) return
    setLoading(true)
    try {
      const data = await api.getAgreement(Number(id))
      setAgreement(data)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadAgreement() }, [id])

  async function handleClone() {
    if (!agreement) return
    setBusy(true)
    try {
      await api.cloneVersion(agreement.agreement.agreementId, {})
      await reloadBootstrap()
      await loadAgreement()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setCloneConfirm(false)
    }
  }

  if (loading) return <div className="p-8 text-center text-foreground/50">Loading…</div>
  if (!agreement) return <div className="p-8 text-center text-foreground/50">Agreement not found.</div>

  const agmt = agreement.agreement
  const versions: any[] = agreement.versions ?? []
  const currentVersion = versions.find((v) => v.isCurrent === 1) ?? versions[0]

  const clientName = bootstrap?.masterData?.clients?.find((c: any) => c.clientId === agmt.clientId)?.clientName
  const teamName = bootstrap?.masterData?.internalTeams?.find((t: any) => t.internalTeamId === agmt.owningTeamId)?.teamName

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <button onClick={() => navigate('/agreements')} className="text-sm text-foreground/60 hover:text-foreground">
        ← Back to Agreements
      </button>

      {/* Agreement header */}
      <div className="rounded-xl border border-border bg-background-panel p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-mono text-sm text-foreground/60">{agmt.agreementCode}</span>
              <StatusBadge status={currentVersion?.statusCode} />
              <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-foreground/70">{agmt.agreementTypeCode}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold text-foreground">{agmt.agreementTitle}</h1>
            <div className="mt-2 flex flex-wrap gap-4 text-sm text-foreground/70">
              {clientName && <span>Client: <span className="text-foreground">{clientName}</span></span>}
              {teamName && <span>Owning Team: <span className="text-foreground">{teamName}</span></span>}
            </div>
          </div>
          <Button onClick={() => setCloneConfirm(true)} disabled={busy} className="bg-background-elevated text-foreground">
            + Clone current version
          </Button>
        </div>
      </div>

      {/* Versions */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-foreground">Versions ({versions.length})</h2>
        {versions.map((version: any) => (
          <VersionRow
            key={version.agreementVersionId}
            version={version}
            agreementId={agmt.agreementId}
            userMap={userMap}
            teamMap={teamMap}
            clientMap={clientMap}
            supplierMap={supplierMap}
            onNavigate={() => navigate(`/agreements/${agmt.agreementId}/versions/${version.agreementVersionId}/edit`)}
          />
        ))}
      </div>

      {/* Audit trail */}
      {(agreement.audit ?? []).length > 0 && (
        <div className="rounded-xl border border-border bg-background-panel p-5">
          <h2 className="mb-3 font-semibold text-foreground">Agreement Audit Trail</h2>
          <div className="divide-y divide-border/40">
            {(agreement.audit ?? []).slice(0, 10).map((entry: any) => (
              <div key={entry.auditLogId} className="py-2 text-xs text-foreground/70">
                <span className="font-medium text-foreground">{entry.actionType}</span>
                {' · '}
                {formatLocalDateTime(entry.changedAt)}
                {entry.changedByUserId && <span> · by {userMap[entry.changedByUserId] ?? `user #${entry.changedByUserId}`}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={cloneConfirm}
        title="Clone current version?"
        message="This will create a new DRAFT version based on the current version, copying all fields, services, RACI assignments, and measures."
        confirmLabel="Clone"
        onConfirm={handleClone}
        onCancel={() => setCloneConfirm(false)}
      />
    </div>
  )
}

function VersionRow({ version, userMap, teamMap, clientMap, supplierMap, onNavigate }: {
  version: any
  agreementId: number
  userMap: Record<string, string>
  teamMap: Record<string, string>
  clientMap: Record<string, string>
  supplierMap: Record<string, string>
  onNavigate: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const canEdit = ['DRAFT', 'REJECTED', 'RETURNED_FOR_REWORK', 'UNDER_REVIEW'].includes(version.statusCode)

  return (
    <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
      {/* Version header */}
      <div className="flex flex-wrap items-center gap-4 p-4">
        <button onClick={() => setExpanded((v) => !v)} className="text-foreground/50 text-sm hover:text-foreground transition">
          {expanded ? '▼' : '▶'}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-foreground">v{version.versionNumber}</span>
            <span className="text-foreground/70 text-sm truncate">{version.versionTitle}</span>
            <StatusBadge status={version.statusCode} />
            {version.isCurrent === 1 && (
              <span className="rounded-full bg-green-900/40 border border-green-700/40 px-2.5 py-0.5 text-xs text-green-300">Current</span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-4 text-xs text-foreground/60">
            <span>Effective: {version.effectiveFrom ?? '—'}</span>
            <span>Review due: {version.reviewDueDate ?? '—'}</span>
            {version.approvalDate && <span>Approved: {formatLocalDateTime(version.approvalDate)}</span>}
            {version.ownerUserId && <span>Owner: {userMap[version.ownerUserId] ?? `user #${version.ownerUserId}`}</span>}
          </div>
        </div>
        {canEdit && (
          <Button onClick={onNavigate} className="shrink-0">
            Open Editor →
          </Button>
        )}
      </div>

      {/* Expanded details */}
      {expanded && (
        <div className="border-t border-border/40 px-4 pb-4 pt-3 space-y-4">
          {version.summaryOfChanges && (
            <div>
              <div className="text-xs font-semibold text-foreground/60 mb-1">Change Summary</div>
              <p className="text-sm text-foreground">{version.summaryOfChanges}</p>
            </div>
          )}

          {/* RACI */}
          {(version.raciAssignments ?? []).length > 0 && (
            <div>
              <div className="text-xs font-semibold text-foreground/60 mb-2">RACI</div>
              <div className="flex flex-wrap gap-2">
                {(version.raciAssignments ?? []).map((r: any, i: number) => {
                  const target = r.userAccountId ? (userMap[r.userAccountId] ?? `user#${r.userAccountId}`)
                    : r.internalTeamId ? (teamMap[r.internalTeamId] ?? `team#${r.internalTeamId}`)
                    : r.clientId ? (clientMap[r.clientId] ?? `client#${r.clientId}`)
                    : r.supplierId ? (supplierMap[r.supplierId] ?? `supp#${r.supplierId}`) : '—'
                  return (
                    <span key={r.agreementRaciId ?? i} className="rounded border border-border px-2 py-0.5 text-xs text-foreground">
                      <span className="font-bold">{r.roleCode}</span> · {target}
                    </span>
                  )
                })}
              </div>
            </div>
          )}

          {/* Measures summary */}
          {(version.measures ?? []).length > 0 && (
            <div>
              <div className="text-xs font-semibold text-foreground/60 mb-2">Measures ({version.measures.length})</div>
              <div className="flex flex-wrap gap-2">
                {version.measures.map((m: any) => (
                  <span key={m.agreementMeasureId} className="rounded border border-border px-2 py-0.5 text-xs text-foreground">
                    {m.measureName}
                    {m.targetValue && <span className="text-foreground/60 ml-1">→ {m.targetValue}{m.unitSymbol ?? ''}</span>}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Approvals */}
          {(version.approvals ?? []).length > 0 && (
            <div>
              <div className="text-xs font-semibold text-foreground/60 mb-2">Approvals</div>
              <div className="space-y-1">
                {version.approvals.map((a: any) => (
                  <div key={a.agreementApprovalId} className="text-xs text-foreground">
                    {userMap[a.approverUserId] ?? `user#${a.approverUserId}`}
                    {' · '}
                    <StatusBadge status={a.statusCode} className="!text-xs" />
                    {a.actionedAt && <span className="text-foreground/60 ml-2">{formatLocalDateTime(a.actionedAt)}</span>}
                    {a.approvalComment && <span className="block text-foreground/60 mt-0.5">"{a.approvalComment}"</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
