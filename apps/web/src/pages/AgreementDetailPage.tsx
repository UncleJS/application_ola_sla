// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useId, useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { Archive, ChevronRight, RotateCcw } from 'lucide-react'
import { useApp, useBootstrapMaps } from '../context/useApp'
import { StatusBadge } from '../components/data/StatusBadge'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'
import { ReviewScheduleCard } from '../components/agreements/ReviewScheduleCard'
import { ApiError, isAbortError } from '../lib/api'
import type { AgreementDetail, AgreementVersion } from '../lib/types'
import { formatDateOnly, formatLocalDateTime } from '../lib/format'
import { useToast } from '../components/feedback/toastContext'

export function AgreementDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { api, setError, reloadBootstrap, isAdmin, user, bootstrap } = useApp()
  const { notify } = useToast()
  const navigate = useNavigate()
  const [agreement, setAgreement] = useState<AgreementDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [cloneConfirm, setCloneConfirm] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiveReason, setArchiveReason] = useState('')
  const [restoreOpen, setRestoreOpen] = useState(false)

  const { userMap, teamMap, clientMap, supplierMap } = useBootstrapMaps()

  const loadAgreement = useCallback(async (signal?: AbortSignal) => {
    if (!id) return
    try {
      const data = await api.getAgreement(Number(id), signal)
      setAgreement(data)
      setLoadError(null)
    } catch (e) {
      if (isAbortError(e)) return
      // 403 (agreement outside the user's team) and 404 are shown on the page itself.
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setLoadError(e.message)
      else setError((e as Error).message)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [api, id, setError])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    void loadAgreement(controller.signal)
    return () => controller.abort()
  }, [loadAgreement])

  async function handleClone() {
    if (!agreement) return
    setBusy(true)
    try {
      await api.cloneVersion(agreement.agreement.agreementId, {})
      await reloadBootstrap()
      await loadAgreement()
      notify('New draft version created.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setCloneConfirm(false)
    }
  }

  async function handleArchive() {
    if (!agreement || !archiveReason.trim()) return
    setBusy(true)
    try {
      setAgreement(await api.archiveAgreement(agreement.agreement.agreementId, archiveReason.trim()))
      await reloadBootstrap()
      setArchiveOpen(false)
      setArchiveReason('')
      notify('Agreement archived.')
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleRestore() {
    if (!agreement) return
    setBusy(true)
    try {
      setAgreement(await api.restoreAgreement(agreement.agreement.agreementId))
      await reloadBootstrap()
      setRestoreOpen(false)
      notify('Agreement restored.')
    } catch (e) {
      notify((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p role="status" className="p-8 text-center text-foreground">Loading…</p>
  if (loadError) {
    return (
      <div role="alert" className="mx-auto max-w-lg space-y-3 rounded-xl border border-danger bg-background-panel p-6 text-center text-foreground">
        <p className="font-semibold">This agreement can't be shown.</p>
        <p className="text-sm">{loadError}</p>
        <Link to="/agreements" className="inline-block text-sm underline underline-offset-2">Back to agreements</Link>
      </div>
    )
  }
  if (!agreement) return <p className="p-8 text-center text-foreground">Agreement not found.</p>

  const agmt = agreement.agreement
  const versions = agreement.versions ?? []
  const currentVersion = versions.find((v) => v.isCurrent === 1) ?? versions[0]

  const clientName = agmt.clientId != null ? clientMap[agmt.clientId] : undefined
  const teamName = agmt.owningTeamId != null ? teamMap[agmt.owningTeamId] : undefined
  const isArchived = Boolean(agmt.archivedAt)
  // Mirrors the API's assertAgreementPermission; the server still decides.
  const me = bootstrap?.currentUser ?? user
  const canManage = isAdmin || (me != null && (
    agmt.owningTeamId != null ? me.internalTeamId === agmt.owningTeamId : me.userAccountId === agmt.createdByUserId
  ))

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <Link to="/agreements" className="text-sm text-foreground underline-offset-2 hover:underline">
        ← Back to Agreements
      </Link>

      {/* Agreement header */}
      <div className="rounded-xl border border-border bg-background-panel p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-mono text-sm text-foreground">{agmt.agreementCode}</span>
              <StatusBadge status={currentVersion?.statusCode} />
              {isArchived && <StatusBadge status="ARCHIVED" />}
              <span className="rounded-full border border-border px-2.5 py-0.5 text-xs text-foreground">{agmt.agreementTypeCode}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold text-foreground">{agmt.agreementTitle}</h1>
            <div className="mt-2 flex flex-wrap gap-4 text-sm text-foreground">
              {clientName && <span>Client: <span className="text-foreground">{clientName}</span></span>}
              {teamName && <span>Owning Team: <span className="text-foreground">{teamName}</span></span>}
            </div>
          </div>
          {!isArchived && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setCloneConfirm(true)} disabled={busy}>
                + Clone current version
              </Button>
              {canManage && (
                <Button variant="danger" onClick={() => setArchiveOpen(true)} disabled={busy}>
                  <Archive aria-hidden="true" className="mr-1.5 inline h-4 w-4" />
                  Archive
                </Button>
              )}
            </div>
          )}
        </div>
        {isArchived && (
          <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-danger bg-background-elevated p-3 text-sm text-foreground">
            <p>
              Archived <span className="font-mono">{formatLocalDateTime(agmt.archivedAt)}</span>
              {agmt.archivedReason && <> — {agmt.archivedReason}</>}. It is read-only and hidden from lists and the dashboard.
            </p>
            {canManage && (
              <Button variant="secondary" onClick={() => setRestoreOpen(true)} disabled={busy}>
                <RotateCcw aria-hidden="true" className="mr-1.5 inline h-4 w-4" />
                Restore
              </Button>
            )}
          </div>
        )}
      </div>

      <ReviewScheduleCard
        agreementId={agmt.agreementId}
        schedule={agreement.reviewSchedule ?? null}
        versionReviewDueDate={currentVersion?.reviewDueDate}
        canManage={canManage}
        readOnly={isArchived}
        teamMap={teamMap}
        onSaved={setAgreement}
        onStale={() => void loadAgreement()}
      />

      {/* Versions */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-foreground">Versions ({versions.length})</h2>
          {versions.length >= 2 && (
            <Link
              to={`/agreements/${agmt.agreementId}/compare`}
              className="rounded-md border border-border bg-background-elevated px-3 py-1.5 text-sm text-foreground hover:bg-muted"
            >
              Compare versions
            </Link>
          )}
        </div>
        {versions.map((version) => (
          <VersionRow
            key={version.agreementVersionId}
            version={version}
            agreementId={agmt.agreementId}
            userMap={userMap}
            teamMap={teamMap}
            clientMap={clientMap}
            supplierMap={supplierMap}
            readOnly={isArchived}
            onNavigate={() => navigate(`/agreements/${agmt.agreementId}/versions/${version.agreementVersionId}/edit`)}
          />
        ))}
      </div>

      {/* Audit trail */}
      {(agreement.audit ?? []).length > 0 && (
        <div className="rounded-xl border border-border bg-background-panel p-5">
          <h2 className="mb-3 font-semibold text-foreground">Agreement Audit Trail</h2>
          <div className="divide-y divide-border/40">
            {(agreement.audit ?? []).slice(0, 10).map((entry) => (
              <div key={entry.auditLogId} className="py-2 text-xs text-foreground">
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
        message="This will create a new DRAFT version based on the current version, copying all fields, services, parties, RACI assignments, and measures."
        confirmLabel="Clone"
        pending={busy}
        onConfirm={handleClone}
        onCancel={() => setCloneConfirm(false)}
      />

      <ConfirmDialog
        open={archiveOpen}
        title="Archive agreement?"
        danger
        pending={busy}
        confirmLabel="Archive"
        confirmDisabled={!archiveReason.trim()}
        message={
          <>
            <p>
              Archive <span className="font-semibold">{agmt.agreementCode}</span>? It becomes read-only and is hidden from
              the agreement list, the dashboard and pending approvals. Version statuses are kept, and it can be restored later.
            </p>
            <div className="mt-3">
              <label htmlFor="agreement-archive-reason" className="mb-1 block text-sm text-foreground">
                Reason <span className="text-xs">(required)</span>
              </label>
              <Input
                id="agreement-archive-reason"
                placeholder="e.g. Contract ended, Replaced by SLA-0042…"
                maxLength={255}
                value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)}
              />
            </div>
          </>
        }
        onConfirm={handleArchive}
        onCancel={() => { setArchiveOpen(false); setArchiveReason('') }}
      />

      <ConfirmDialog
        open={restoreOpen}
        title="Restore agreement?"
        pending={busy}
        confirmLabel="Restore"
        message={<p>Restore <span className="font-semibold">{agmt.agreementCode}</span>? It returns to the lists and can be edited again.</p>}
        onConfirm={handleRestore}
        onCancel={() => setRestoreOpen(false)}
      />
    </div>
  )
}

function VersionRow({ version, userMap, teamMap, clientMap, supplierMap, readOnly, onNavigate }: {
  version: AgreementVersion
  agreementId: number
  readOnly: boolean
  userMap: Record<string, string>
  teamMap: Record<string, string>
  clientMap: Record<string, string>
  supplierMap: Record<string, string>
  onNavigate: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  // Matches the server's editable statuses (apps/api EDITABLE_STATUSES).
  // An archived agreement is read-only whatever the version status.
  const canEdit = !readOnly && ['DRAFT', 'UNDER_REVIEW', 'REJECTED'].includes(version.statusCode)
  const measures = version.measures ?? []
  const approvals = version.approvals ?? []

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background-panel">
      <div className="flex flex-wrap items-center gap-4 p-4">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={detailsId}
          aria-label={`Details for version ${version.versionNumber}`}
          className="rounded p-1 text-foreground hover:bg-muted"
        >
          <ChevronRight aria-hidden="true" className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-foreground">v{version.versionNumber}</span>
            <span className="truncate text-sm text-foreground">{version.versionTitle}</span>
            <StatusBadge status={version.statusCode} />
            {version.isCurrent === 1 && (
              <span className="rounded-full border border-primary bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-foreground">Current</span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-4 text-xs text-foreground">
            <span>Effective: <span className="font-mono">{formatDateOnly(version.effectiveFrom)}</span></span>
            <span>Review due: <span className="font-mono">{formatDateOnly(version.reviewDueDate)}</span></span>
            {version.approvalDate && <span>Approved: <span className="font-mono">{formatLocalDateTime(version.approvalDate)}</span></span>}
            {version.ownerTeamId != null && <span>Owner team: {teamMap[version.ownerTeamId] ?? `team #${version.ownerTeamId}`}</span>}
          </div>
        </div>
        {canEdit && (
          <Button onClick={onNavigate} className="shrink-0" aria-label={`Open editor for version ${version.versionNumber}`}>
            Open Editor →
          </Button>
        )}
      </div>

      <div id={detailsId} hidden={!expanded} className="space-y-4 border-t border-border px-4 pb-4 pt-3">
        {version.summaryOfChanges && (
          <div>
            <h3 className="mb-1 text-xs font-semibold text-foreground">Change Summary</h3>
            <p className="text-sm text-foreground">{version.summaryOfChanges}</p>
          </div>
        )}

        {(version.parties ?? []).length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-foreground">Parties</h3>
            <ul className="flex flex-wrap gap-2">
              {(version.parties ?? []).map((p, i) => {
                const name = p.internalTeamId ? (teamMap[p.internalTeamId] ?? `team#${p.internalTeamId}`)
                  : p.clientId ? (clientMap[p.clientId] ?? `client#${p.clientId}`)
                  : p.supplierId ? (supplierMap[p.supplierId] ?? `supp#${p.supplierId}`) : '—'
                return (
                  <li key={p.agreementPartyId ?? i} className="rounded border border-border px-2 py-0.5 text-xs text-foreground" title={p.notes ?? undefined}>
                    <span className="font-bold">{p.roleLabel}</span> · {name}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {(version.raciAssignments ?? []).length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-foreground">RACI</h3>
            <ul className="flex flex-wrap gap-2">
              {(version.raciAssignments ?? []).map((r, i) => {
                const target = r.internalTeamId ? (teamMap[r.internalTeamId] ?? `team#${r.internalTeamId}`)
                  : r.clientId ? (clientMap[r.clientId] ?? `client#${r.clientId}`)
                  : r.supplierId ? (supplierMap[r.supplierId] ?? `supp#${r.supplierId}`) : '—'
                return (
                  <li key={r.agreementRaciId ?? i} className="rounded border border-border px-2 py-0.5 text-xs text-foreground">
                    <span className="font-bold">{r.roleCode}</span> · {target}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {measures.length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-foreground">Measures ({measures.length})</h3>
            <ul className="flex flex-wrap gap-2">
              {measures.map((m) => (
                <li key={m.agreementMeasureId} className="rounded border border-border px-2 py-0.5 text-xs text-foreground">
                  {m.measureName}
                  {m.targetValue && <span className="ml-1">→ {m.targetValue}{m.unitSymbol ?? ''}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {approvals.length > 0 && (
          <div>
            <h3 className="mb-2 text-xs font-semibold text-foreground">Approvals</h3>
            <ul className="space-y-1">
              {approvals.map((a) => (
                <li key={a.agreementApprovalId} className="text-xs text-foreground">
                  {userMap[a.approverUserId] ?? `user#${a.approverUserId}`}
                  {' · '}
                  <StatusBadge status={a.statusCode} />
                  {a.actionedAt && <span className="ml-2 font-mono">{formatLocalDateTime(a.actionedAt)}</span>}
                  {a.approvalComment && <span className="mt-0.5 block">"{a.approvalComment}"</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
