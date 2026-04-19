import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import type { RaciRowDraft } from '../context/AppContext'
import { assignmentToDraft, draftRowToAssignment } from '../context/AppContext'
import { RaciBuilder } from '../components/forms/RaciBuilder'
import { ServiceMultiSelect } from '../components/forms/ServiceMultiSelect'
import { StatusBadge } from '../components/data/StatusBadge'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Textarea } from '../components/ui/Textarea'
import { DateOnlyInput } from '../components/ui/DateOnlyInput'
import { formatLocalDateTime } from '../lib/format'

const emptyMeasureForm = {
  measureCategoryId: '',
  measureName: '',
  measureDescription: '',
  measurementUnitId: '',
  targetValue: '',
  thresholdValue: '',
  formula: '',
  measurementSource: '',
  measurementFrequencyId: '',
  reportingPeriod: '',
  sortOrder: '0',
}

export function VersionEditorPage() {
  const { id, versionId } = useParams<{ id: string; versionId: string }>()
  const { api, bootstrap, setError, reloadBootstrap } = useApp()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [agreement, setAgreement] = useState<any>(null)
  const [version, setVersion] = useState<any>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Version fields
  const [versionForm, setVersionForm] = useState<any>(null)
  const [serviceIds, setServiceIds] = useState<number[]>([])

  // RACI
  const [versionRaci, setVersionRaci] = useState<RaciRowDraft[]>([])

  // Measures
  const [measures, setMeasures] = useState<any[]>([])
  const [measureForm, setMeasureForm] = useState(emptyMeasureForm)
  const [editingMeasureId, setEditingMeasureId] = useState<number | null>(null)
  const [measureRaciDraft, setMeasureRaciDraft] = useState<Record<number, RaciRowDraft[]>>({})
  const [expandedMeasureId, setExpandedMeasureId] = useState<number | null>(null)

  // Approvers (explicit picker — separate from RACI)
  const [selectedApproverIds, setSelectedApproverIds] = useState<number[]>([])

  // Dialogs
  const [submitConfirm, setSubmitConfirm] = useState(false)
  const [approveConfirm, setApproveConfirm] = useState(false)
  const [returnConfirm, setReturnConfirm] = useState(false)
  const [rejectConfirm, setRejectConfirm] = useState(false)
  const [approveComment, setApproveComment] = useState('')

  const masterData = bootstrap?.masterData ?? {}

  function showToast(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(null), 3500)
  }

  async function load() {
    if (!id || !versionId) return
    setLoading(true)
    try {
      const detail = await api.getAgreement(Number(id))
      const v = detail.versions.find((x: any) => x.agreementVersionId === Number(versionId))
      if (!v) { setError('Version not found'); return }
      setAgreement(detail.agreement)
      setVersion(v)
      setVersionForm({
        versionTitle: v.versionTitle ?? '',
        summaryOfChanges: v.summaryOfChanges ?? '',
        documentBody: v.documentBody ?? '',
        documentFormatCode: v.documentFormatCode ?? 'MARKDOWN',
        effectiveFrom: v.effectiveFrom ? v.effectiveFrom.slice(0, 10) : '',
        reviewDueDate: v.reviewDueDate ? v.reviewDueDate.slice(0, 10) : '',
        ownerTeamId: v.ownerTeamId ? String(v.ownerTeamId) : '',
      })
      setServiceIds((v.services ?? []).map((s: any) => s.serviceId))
      setVersionRaci((v.raciAssignments ?? []).map(assignmentToDraft))
      setMeasures(v.measures ?? [])
      const mrd: Record<number, RaciRowDraft[]> = {}
      for (const m of v.measures ?? []) {
        mrd[m.agreementMeasureId] = (m.raciAssignments ?? []).map(assignmentToDraft)
      }
      setMeasureRaciDraft(mrd)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [id, versionId])

  // ── Version save ──────────────────────────────────────────────────────────
  async function saveVersion(e: React.FormEvent) {
    e.preventDefault()
    if (!versionForm) return
    setBusy(true)
    try {
      await api.updateVersion(Number(versionId), {
        ...versionForm,
        effectiveFrom: versionForm.effectiveFrom || null,
        reviewDueDate: versionForm.reviewDueDate || null,
        ownerTeamId: versionForm.ownerTeamId ? Number(versionForm.ownerTeamId) : null,
        serviceIds,
      })
      await reloadBootstrap()
      showToast('Version saved.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // ── RACI save ─────────────────────────────────────────────────────────────
  async function saveRaci() {
    setBusy(true)
    try {
      await api.updateRaci(Number(versionId), { assignments: versionRaci.map(draftRowToAssignment) })
      await load()
      showToast('RACI saved.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // ── Status transitions ────────────────────────────────────────────────────
  async function submitForReview() {
    const hasAccountableTeam = versionRaci.some((r) => r.roleCode === 'A' && r.stakeholderType === 'team' && r.entityId)
    if (!hasAccountableTeam) {
      setError('Add at least one Accountable (A) team row to the RACI and save it before submitting for review.')
      return
    }
    if (selectedApproverIds.length === 0) {
      setError('Select at least one approver before submitting for review.')
      return
    }
    setBusy(true)
    try {
      await api.transitionStatus(Number(versionId), { statusCode: 'UNDER_REVIEW', approverUserIds: selectedApproverIds })
      await load()
      await reloadBootstrap()
      showToast('Submitted for review.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setSubmitConfirm(false)
    }
  }

  async function decideApproval(decision: 'APPROVED' | 'REJECTED' | 'RETURNED_FOR_REWORK') {
    setBusy(true)
    try {
      await api.decideApproval(Number(versionId), { decision, comment: approveComment || null })
      await load()
      await reloadBootstrap()
      showToast(`Decision recorded: ${decision}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setApproveConfirm(false)
      setReturnConfirm(false)
      setRejectConfirm(false)
      setApproveComment('')
    }
  }

  // ── Measures ──────────────────────────────────────────────────────────────
  function startEditMeasure(m: any) {
    setEditingMeasureId(m.agreementMeasureId)
    setExpandedMeasureId(null)
    setMeasureForm({
      measureCategoryId: m.measureCategoryId ? String(m.measureCategoryId) : '',
      measureName: m.measureName ?? '',
      measureDescription: m.measureDescription ?? '',
      measurementUnitId: m.measurementUnitId ? String(m.measurementUnitId) : '',
      targetValue: m.targetValue ?? '',
      thresholdValue: m.thresholdValue ?? '',
      formula: m.formula ?? '',
      measurementSource: m.measurementSource ?? '',
      measurementFrequencyId: m.measurementFrequencyId ? String(m.measurementFrequencyId) : '',
      reportingPeriod: m.reportingPeriod ?? '',
      sortOrder: String(m.sortOrder ?? 0),
    })
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })
  }

  async function submitMeasure(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const payload = {
        measureCategoryId: measureForm.measureCategoryId ? Number(measureForm.measureCategoryId) : null,
        measureName: measureForm.measureName,
        measureDescription: measureForm.measureDescription || null,
        measurementUnitId: measureForm.measurementUnitId ? Number(measureForm.measurementUnitId) : null,
        targetValue: measureForm.targetValue || null,
        thresholdValue: measureForm.thresholdValue || null,
        formula: measureForm.formula || null,
        measurementSource: measureForm.measurementSource || null,
        measurementFrequencyId: measureForm.measurementFrequencyId ? Number(measureForm.measurementFrequencyId) : null,
        reportingPeriod: measureForm.reportingPeriod || null,
        sortOrder: measureForm.sortOrder ? Number(measureForm.sortOrder) : 0,
      }
      if (editingMeasureId) {
        await api.updateMeasure(Number(versionId), editingMeasureId, payload)
      } else {
        await api.createMeasure(Number(versionId), payload)
      }
      setMeasureForm(emptyMeasureForm)
      setEditingMeasureId(null)
      await load()
      showToast(editingMeasureId ? 'Measure updated.' : 'Measure added.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function deleteMeasure(measureId: number) {
    setBusy(true)
    try {
      await api.deleteMeasure(Number(versionId), measureId)
      await load()
      showToast('Measure removed.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveMeasureRaci(measureId: number) {
    const rows = measureRaciDraft[measureId] ?? []
    setBusy(true)
    try {
      await api.replaceMeasureRaci(Number(versionId), measureId, { assignments: rows.map(draftRowToAssignment) })
      await load()
      showToast('Measure RACI saved.')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const userMap = Object.fromEntries(
    (masterData.users ?? []).map((u: any) => [u.userAccountId, u.fullName])
  )

  if (loading) return <div className="p-8 text-center text-foreground/50">Loading…</div>
  if (!versionForm || !version) return <div className="p-8 text-center text-foreground/50">Version not found.</div>

  const canEdit = ['DRAFT', 'REJECTED', 'RETURNED_FOR_REWORK'].includes(version.statusCode)
  const canSubmit = ['DRAFT', 'REJECTED', 'RETURNED_FOR_REWORK'].includes(version.statusCode)
  const canDecide = version.statusCode === 'UNDER_REVIEW'

  const clientName = bootstrap?.masterData?.clients?.find(
    (c: any) => c.clientId === agreement?.clientId
  )?.clientName

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-foreground/60">
        <button onClick={() => navigate('/agreements')} className="hover:text-foreground">Agreements</button>
        <span>→</span>
        <button onClick={() => navigate(`/agreements/${id}`)} className="hover:text-foreground">{agreement?.agreementCode}</button>
        <span>→</span>
        <span className="text-foreground">v{version.versionNumber} Editor</span>
      </div>

      {/* Page title + status */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold text-foreground">{agreement?.agreementCode} · {version.versionTitle}</h1>
        <StatusBadge status={version.statusCode} />
        {clientName && (
          <span className="text-sm text-foreground/70">Client: <span className="text-foreground font-medium">{clientName}</span></span>
        )}
        {!canEdit && (
          <span className="text-xs text-amber-400">This version is read-only in status {version.statusCode}.</span>
        )}
      </div>

      {/* ── 3-column editor ─────────────────────────────────────────────────── */}
      <div className="grid gap-5 xl:grid-cols-[1fr_2fr_1fr]">

        {/* LEFT — Version fields */}
        <form onSubmit={saveVersion} className="rounded-xl border border-border bg-background-panel p-5 space-y-4 h-fit">
          <h2 className="font-semibold text-foreground">Version Fields</h2>

          <label className="block text-sm text-foreground">
            Version title
            <Input className="mt-1" value={versionForm.versionTitle} onChange={(e) => setVersionForm((f: any) => ({ ...f, versionTitle: e.target.value }))} disabled={!canEdit} />
          </label>

          <label className="block text-sm text-foreground">
            Effective from
            <DateOnlyInput className="mt-1" value={versionForm.effectiveFrom} onChange={(v) => setVersionForm((f: any) => ({ ...f, effectiveFrom: v }))} disabled={!canEdit} />
          </label>

          <label className="block text-sm text-foreground">
            Review due
            <DateOnlyInput className="mt-1" value={versionForm.reviewDueDate} onChange={(v) => setVersionForm((f: any) => ({ ...f, reviewDueDate: v }))} disabled={!canEdit} />
          </label>

          <label className="block text-sm text-foreground">
            Owner Team
            <Select className="mt-1" value={versionForm.ownerTeamId} onChange={(e) => setVersionForm((f: any) => ({ ...f, ownerTeamId: e.target.value }))} disabled={!canEdit}>
              <option value="">None</option>
              {(masterData.internalTeams ?? []).map((t: any) => (
                <option key={t.internalTeamId} value={t.internalTeamId}>{t.teamName}</option>
              ))}
            </Select>
          </label>

          <label className="block text-sm text-foreground">
            Services
            <div className="mt-1">
              <ServiceMultiSelect value={serviceIds} onChange={setServiceIds} />
            </div>
          </label>

          <label className="block text-sm text-foreground">
            Change summary
            <Textarea className="mt-1" value={versionForm.summaryOfChanges} onChange={(e) => setVersionForm((f: any) => ({ ...f, summaryOfChanges: e.target.value }))} disabled={!canEdit} />
          </label>

          <Button type="submit" disabled={busy || !canEdit} className="w-full">Save Version</Button>
        </form>

        {/* CENTRE — Document body */}
        <div className="rounded-xl border border-border bg-background-panel p-5 space-y-3 flex flex-col">
          <h2 className="font-semibold text-foreground">Document Body (Markdown)</h2>
          <Textarea
            className="flex-1 min-h-[480px] font-mono text-xs"
            value={versionForm.documentBody}
            onChange={(e) => setVersionForm((f: any) => ({ ...f, documentBody: e.target.value }))}
            disabled={!canEdit}
          />
          <p className="text-xs text-foreground/40">Use "Save Version" (left column) to persist document body changes.</p>
        </div>

        {/* RIGHT — RACI + Approvals */}
        <div className="space-y-5">
          {/* RACI */}
          <div className="rounded-xl border border-border bg-background-panel p-5 space-y-3">
            <h2 className="font-semibold text-foreground">Version RACI</h2>
            <RaciBuilder
              draft={versionRaci}
              onChange={setVersionRaci}
              onSave={saveRaci}
              busy={busy}
              canEdit={canEdit}
            />
          </div>

          {/* Approvals / Actions */}
          <div className="rounded-xl border border-border bg-background-panel p-5 space-y-3">
            <h2 className="font-semibold text-foreground">Approvals</h2>

            {/* Existing approvals */}
            {(version.approvals ?? []).length > 0 && (
              <div className="space-y-2 pb-2">
                {(version.approvals ?? []).map((a: any) => (
                  <div key={a.agreementApprovalId} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-foreground">{userMap[a.approverUserId] ?? `user#${a.approverUserId}`}</span>
                    <StatusBadge status={a.statusCode} />
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 border-t border-border/40 pt-3">
              {canSubmit && (
                <>
                  {/* Approver picker */}
                  <div className="space-y-1">
                    <p className="text-xs text-foreground/70 font-medium">Approvers</p>
                    <div className="max-h-40 overflow-y-auto rounded border border-border bg-background p-2 space-y-1">
                      {(masterData.users ?? []).map((u: any) => (
                        <label key={u.userAccountId} className="flex items-center gap-2 text-sm cursor-pointer hover:text-foreground text-foreground/80">
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked={selectedApproverIds.includes(u.userAccountId)}
                            onChange={(e) =>
                              setSelectedApproverIds((prev) =>
                                e.target.checked
                                  ? [...prev, u.userAccountId]
                                  : prev.filter((id) => id !== u.userAccountId)
                              )
                            }
                          />
                          {u.fullName}
                        </label>
                      ))}
                    </div>
                  </div>
                  <Button className="w-full" disabled={busy} onClick={() => setSubmitConfirm(true)}>
                    Submit for Review
                  </Button>
                </>
              )}
              {canDecide && (
                <>
                  <Button className="w-full bg-green-800 hover:brightness-110" disabled={busy} onClick={() => setApproveConfirm(true)}>
                    Approve
                  </Button>
                  <Button className="w-full bg-orange-800 hover:brightness-110" disabled={busy} onClick={() => setReturnConfirm(true)}>
                    Return for Rework
                  </Button>
                  <Button className="w-full bg-red-800 hover:brightness-110" disabled={busy} onClick={() => setRejectConfirm(true)}>
                    Reject
                  </Button>
                </>
              )}
              {!canSubmit && !canDecide && (
                <p className="text-xs text-foreground/50">No workflow actions available in status {version.statusCode}.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Measures ──────────────────────────────────────────────────────────── */}
      <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="font-semibold text-foreground">Measures ({measures.length})</h2>
        </div>

        {/* Existing measures */}
        {measures.length > 0 && (
          <div className="divide-y divide-border/40">
            {measures.map((m: any) => (
              <MeasureRow
                key={m.agreementMeasureId}
                measure={m}
                canEdit={canEdit}
                busy={busy}
                expanded={expandedMeasureId === m.agreementMeasureId}
                onToggle={() => setExpandedMeasureId((v) => v === m.agreementMeasureId ? null : m.agreementMeasureId)}
                onEdit={() => startEditMeasure(m)}
                onDelete={() => deleteMeasure(m.agreementMeasureId)}
                raciDraft={measureRaciDraft[m.agreementMeasureId] ?? []}
                onRaciChange={(draft) => setMeasureRaciDraft((c) => ({ ...c, [m.agreementMeasureId]: draft }))}
                onRaciSave={() => saveMeasureRaci(m.agreementMeasureId)}
              />
            ))}
          </div>
        )}

        {/* Measure add/edit form */}
        {canEdit && (
          <div className="border-t border-border px-5 py-5">
            <h3 className="font-semibold text-foreground mb-4">
              {editingMeasureId ? `Edit Measure #${editingMeasureId}` : 'Add Measure'}
            </h3>
            <form onSubmit={submitMeasure} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <label className="block text-sm text-foreground sm:col-span-2">
                  Measure name <span className="text-red-400">*</span>
                  <Input className="mt-1" value={measureForm.measureName} onChange={(e) => setMeasureForm((f) => ({ ...f, measureName: e.target.value }))} required />
                </label>
                <label className="block text-sm text-foreground">
                  Category
                  <Select className="mt-1" value={measureForm.measureCategoryId} onChange={(e) => setMeasureForm((f) => ({ ...f, measureCategoryId: e.target.value }))}>
                    <option value="">None</option>
                    {(masterData.measureCategories ?? []).map((c: any) => (
                      <option key={c.measureCategoryId} value={c.measureCategoryId}>{c.categoryName}</option>
                    ))}
                  </Select>
                </label>
                <label className="block text-sm text-foreground">
                  Target value
                  <Input className="mt-1" value={measureForm.targetValue} onChange={(e) => setMeasureForm((f) => ({ ...f, targetValue: e.target.value }))} placeholder="e.g. 99.9" />
                </label>
                <label className="block text-sm text-foreground">
                  Threshold value
                  <Input className="mt-1" value={measureForm.thresholdValue} onChange={(e) => setMeasureForm((f) => ({ ...f, thresholdValue: e.target.value }))} placeholder="e.g. 99.0" />
                </label>
                <label className="block text-sm text-foreground">
                  Unit
                  <Select className="mt-1" value={measureForm.measurementUnitId} onChange={(e) => setMeasureForm((f) => ({ ...f, measurementUnitId: e.target.value }))}>
                    <option value="">None</option>
                    {(masterData.measurementUnits ?? []).map((u: any) => (
                      <option key={u.measurementUnitId} value={u.measurementUnitId}>{u.unitName}{u.unitSymbol ? ` (${u.unitSymbol})` : ''}</option>
                    ))}
                  </Select>
                </label>
                <label className="block text-sm text-foreground">
                  Frequency
                  <Select className="mt-1" value={measureForm.measurementFrequencyId} onChange={(e) => setMeasureForm((f) => ({ ...f, measurementFrequencyId: e.target.value }))}>
                    <option value="">None</option>
                    {(masterData.measurementFrequencies ?? []).map((f: any) => (
                      <option key={f.measurementFrequencyId} value={f.measurementFrequencyId}>{f.frequencyName}</option>
                    ))}
                  </Select>
                </label>
                <label className="block text-sm text-foreground">
                  Reporting period
                  <Input className="mt-1" value={measureForm.reportingPeriod} onChange={(e) => setMeasureForm((f) => ({ ...f, reportingPeriod: e.target.value }))} placeholder="e.g. Monthly" />
                </label>
                <label className="block text-sm text-foreground">
                  Sort order
                  <Input type="number" className="mt-1" value={measureForm.sortOrder} onChange={(e) => setMeasureForm((f) => ({ ...f, sortOrder: e.target.value }))} />
                </label>
                <label className="block text-sm text-foreground sm:col-span-2 lg:col-span-3">
                  Description
                  <Input className="mt-1" value={measureForm.measureDescription} onChange={(e) => setMeasureForm((f) => ({ ...f, measureDescription: e.target.value }))} />
                </label>
                <label className="block text-sm text-foreground sm:col-span-2 lg:col-span-3">
                  Measurement source
                  <Input className="mt-1" value={measureForm.measurementSource} onChange={(e) => setMeasureForm((f) => ({ ...f, measurementSource: e.target.value }))} placeholder="e.g. Monitoring dashboard" />
                </label>
                <label className="block text-sm text-foreground sm:col-span-2 lg:col-span-3">
                  Formula
                  <Textarea className="mt-1 font-mono text-xs" value={measureForm.formula} onChange={(e) => setMeasureForm((f) => ({ ...f, formula: e.target.value }))} placeholder="e.g. (uptime_minutes / total_minutes) * 100" />
                </label>
              </div>
              <div className="flex gap-3">
                <Button type="submit" disabled={busy}>{editingMeasureId ? 'Update Measure' : 'Add Measure'}</Button>
                {editingMeasureId && (
                  <button type="button" className="px-3 py-2 rounded-md border border-border bg-background-elevated text-sm text-foreground hover:brightness-110"
                    onClick={() => { setEditingMeasureId(null); setMeasureForm(emptyMeasureForm) }}>
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
        {!canEdit && measures.length === 0 && (
          <div className="px-5 py-4 text-sm text-foreground/50">No measures for this version.</div>
        )}
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 rounded-lg border border-green-700/60 bg-green-950 px-5 py-3 text-sm text-foreground shadow-xl">
          ✓ {toast}
        </div>
      )}

      {/* Dialogs */}
      <ConfirmDialog
        open={submitConfirm}
        title="Submit for review?"
        message="This will move the version to UNDER_REVIEW and notify the selected approvers. Make sure the RACI is saved first."
        confirmLabel="Submit for Review"
        onConfirm={submitForReview}
        onCancel={() => setSubmitConfirm(false)}
      />
      <ConfirmDialog
        open={approveConfirm}
        title="Approve this version?"
        message={
          <div className="space-y-2">
            <p>Your approval will be recorded. If all approvers approve, the version will move to APPROVED.</p>
            <label className="block text-sm">
              Comment (optional)
              <Textarea className="mt-1" value={approveComment} onChange={(e) => setApproveComment(e.target.value)} />
            </label>
          </div>
        }
        confirmLabel="Approve"
        onConfirm={() => decideApproval('APPROVED')}
        onCancel={() => { setApproveConfirm(false); setApproveComment('') }}
      />
      <ConfirmDialog
        open={returnConfirm}
        title="Return for rework?"
        message={
          <div className="space-y-2">
            <p>The version will be moved to REJECTED and returned to the author for rework.</p>
            <label className="block text-sm">
              Comment (optional)
              <Textarea className="mt-1" value={approveComment} onChange={(e) => setApproveComment(e.target.value)} />
            </label>
          </div>
        }
        confirmLabel="Return for Rework"
        danger
        onConfirm={() => decideApproval('RETURNED_FOR_REWORK')}
        onCancel={() => { setReturnConfirm(false); setApproveComment('') }}
      />
      <ConfirmDialog
        open={rejectConfirm}
        title="Reject this version?"
        message={
          <div className="space-y-2">
            <p className="text-red-400">This will permanently reject the version. This cannot be undone.</p>
            <label className="block text-sm">
              Comment (optional)
              <Textarea className="mt-1" value={approveComment} onChange={(e) => setApproveComment(e.target.value)} />
            </label>
          </div>
        }
        confirmLabel="Reject"
        danger
        onConfirm={() => decideApproval('REJECTED')}
        onCancel={() => { setRejectConfirm(false); setApproveComment('') }}
      />
    </div>
  )
}

// ── Measure row ───────────────────────────────────────────────────────────────
function MeasureRow({ measure, canEdit, busy, expanded, onToggle, onEdit, onDelete, raciDraft, onRaciChange, onRaciSave }: {
  measure: any
  canEdit: boolean
  busy: boolean
  expanded: boolean
  onToggle: () => void
  onEdit: () => void
  onDelete: () => void
  raciDraft: RaciRowDraft[]
  onRaciChange: (draft: RaciRowDraft[]) => void
  onRaciSave: () => Promise<void>
}) {
  const [deleteConfirm, setDeleteConfirm] = useState(false)

  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-4">
        <button onClick={onToggle} className="text-foreground/40 hover:text-foreground text-sm mt-0.5">
          {expanded ? '▼' : '▶'}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">{measure.measureName}</span>
            {measure.categoryName && (
              <span className="rounded bg-background px-1.5 py-0.5 text-xs text-foreground/70">{measure.categoryName}</span>
            )}
            {measure.frequencyName && (
              <span className="text-xs text-foreground/60">{measure.frequencyName}</span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-4 text-xs text-foreground/70">
            {measure.targetValue && <span>Target: <strong className="text-foreground">{measure.targetValue}</strong>{measure.unitSymbol ? ` ${measure.unitSymbol}` : ''}</span>}
            {measure.thresholdValue && <span>Threshold: <strong className="text-foreground">{measure.thresholdValue}</strong>{measure.unitSymbol ? ` ${measure.unitSymbol}` : ''}</span>}
            {measure.reportingPeriod && <span>Period: {measure.reportingPeriod}</span>}
            {measure.measurementSource && <span>Source: {measure.measurementSource}</span>}
          </div>
          {measure.measureDescription && (
            <p className="mt-1 text-xs text-foreground/60">{measure.measureDescription}</p>
          )}
          {measure.formula && (
            <div className="mt-1 font-mono text-xs text-foreground/70 bg-background/60 rounded px-2 py-0.5 inline-block">{measure.formula}</div>
          )}
        </div>
        {canEdit && (
          <div className="flex gap-2 shrink-0">
            <button onClick={onEdit} className="rounded border border-border bg-background-elevated px-2.5 py-1.5 text-xs text-foreground hover:brightness-110 transition">
              Edit
            </button>
            <button onClick={() => setDeleteConfirm(true)} disabled={busy} className="rounded border border-red-800/50 bg-red-900/30 px-2.5 py-1.5 text-xs text-foreground hover:brightness-110 transition">
              Remove
            </button>
          </div>
        )}
      </div>

      {/* Measure RACI */}
      {expanded && (
        <div className="mt-4 ml-6 rounded-lg border border-border/40 bg-background/40 p-4 space-y-2">
          <h4 className="text-xs font-semibold text-foreground">Measure RACI</h4>
          <RaciBuilder
            draft={raciDraft}
            onChange={onRaciChange}
            onSave={onRaciSave}
            busy={busy}
            canEdit={canEdit}
          />
        </div>
      )}

      <ConfirmDialog
        open={deleteConfirm}
        title="Remove measure?"
        message={`Remove "${measure.measureName}" from this version? This cannot be undone.`}
        confirmLabel="Remove"
        danger
        onConfirm={() => { setDeleteConfirm(false); onDelete() }}
        onCancel={() => setDeleteConfirm(false)}
      />
    </div>
  )
}
