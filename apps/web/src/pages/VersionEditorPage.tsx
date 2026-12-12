// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useApp, useBootstrapMaps } from '../context/useApp'
import type { RaciRowDraft } from '../lib/raci'
import { assignmentToDraft, draftRowToAssignment } from '../lib/raci'
import { RaciBuilder } from '../components/forms/RaciBuilder'
import { PartyBuilder } from '../components/forms/PartyBuilder'
import type { PartyRowDraft } from '../lib/parties'
import { draftToParty, partyDraftProblem, partyToDraft } from '../lib/parties'
import { ServiceMultiSelect } from '../components/forms/ServiceMultiSelect'
import { StatusBadge } from '../components/data/StatusBadge'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'
import { useToast } from '../components/feedback/toastContext'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Textarea } from '../components/ui/Textarea'
import { DateOnlyInput } from '../components/ui/DateOnlyInput'
import { FieldError, FormStatus, RequiredMark } from '../components/ui/FieldError'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { ApiError, isAbortError } from '../lib/api'
import type { Agreement, AgreementVersion, Measure } from '../lib/types'
import { dateOnlyError, formatDateOnly, toDateOnlyValue } from '../lib/format'
import { fieldA11y, focusFirstInvalid, hasErrors, type FieldErrors } from '../lib/formErrors'
import { DIRECTION_OPTIONS, directionChoice, directionPayload, isRecordableVersion, RECORDABLE_VERSION_STATUSES, VERSION_CSV_TEMPLATE, type DirectionChoice } from '../lib/results'
import { SlideOver } from '../components/layout/SlideOver'
import { AttachmentsPanel } from '../components/attachments/AttachmentsPanel'
import { ExportButtons } from '../components/export/ExportButtons'
import { MeasureResultsPanel } from '../components/results/MeasureResultsPanel'
import { ResultImport } from '../components/results/ResultImport'

const emptyMeasureForm = {
  measureCategoryId: '',
  measureName: '',
  measureDescription: '',
  measurementUnitId: '',
  targetValue: '',
  thresholdValue: '',
  higherIsBetter: '' as DirectionChoice,
  formula: '',
  measurementSource: '',
  measurementFrequencyId: '',
  reportingPeriod: '',
  sortOrder: '0',
}

type VersionForm = {
  versionTitle: string
  summaryOfChanges: string
  documentBody: string
  documentFormatCode: string
  effectiveFrom: string
  reviewDueDate: string
  ownerTeamId: string
}

function toVersionForm(v: AgreementVersion): VersionForm {
  return {
    versionTitle: v.versionTitle ?? '',
    summaryOfChanges: v.summaryOfChanges ?? '',
    documentBody: v.documentBody ?? '',
    documentFormatCode: v.documentFormatCode ?? 'MARKDOWN',
    effectiveFrom: toDateOnlyValue(v.effectiveFrom),
    reviewDueDate: toDateOnlyValue(v.reviewDueDate),
    ownerTeamId: v.ownerTeamId ? String(v.ownerTeamId) : '',
  }
}

const serviceIdsOf = (v: AgreementVersion): number[] => (v.services ?? []).map((s) => s.serviceId)

function measureDrafts(list: Measure[]) {
  const drafts: Record<number, RaciRowDraft[]> = {}
  for (const m of list) drafts[m.agreementMeasureId] = (m.raciAssignments ?? []).map(assignmentToDraft)
  return drafts
}

/** Statuses in which the server accepts content edits (apps/api EDITABLE_STATUSES). */
const EDITABLE_STATUSES = ['DRAFT', 'UNDER_REVIEW', 'REJECTED']

const DECISION_LABEL = {
  APPROVED: 'approved',
  REJECTED: 'rejected',
  RETURNED_FOR_REWORK: 'returned for rework',
} as const

export function VersionEditorPage() {
  const { id, versionId } = useParams<{ id: string; versionId: string }>()
  const { api, bootstrap, user, setError, reloadBootstrap } = useApp()
  const currentUserId: number | undefined = (bootstrap?.currentUser ?? user)?.userAccountId
  const { notify } = useToast()
  const versionFormRef = useRef<HTMLFormElement>(null)
  const measureFormRef = useRef<HTMLFormElement>(null)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [agreement, setAgreement] = useState<Agreement | null>(null)
  const [version, setVersion] = useState<AgreementVersion | null>(null)
  // effectiveFrom of the agreement's ACTIVE version (another version); a new one may not start earlier.
  const [activeEffectiveFrom, setActiveEffectiveFrom] = useState('')

  // Version fields, plus the last saved copy for the dirty check.
  const [versionForm, setVersionForm] = useState<VersionForm | null>(null)
  const [serviceIds, setServiceIds] = useState<number[]>([])
  const [savedVersion, setSavedVersion] = useState<{ form: VersionForm; serviceIds: number[] } | null>(null)

  // RACI
  const [versionRaci, setVersionRaci] = useState<RaciRowDraft[]>([])
  const [savedRaci, setSavedRaci] = useState<RaciRowDraft[]>([])

  // Parties
  const [parties, setParties] = useState<PartyRowDraft[]>([])
  const [savedParties, setSavedParties] = useState<PartyRowDraft[]>([])

  // Measures
  const [measures, setMeasures] = useState<Measure[]>([])
  const [measureForm, setMeasureForm] = useState(emptyMeasureForm)
  // What the measure form started from: blank when adding, the measure's values when editing.
  const [measureBaseline, setMeasureBaseline] = useState(emptyMeasureForm)
  const [measureErrors, setMeasureErrors] = useState<FieldErrors>({})
  const [measureFormError, setMeasureFormError] = useState<string | null>(null)
  const [editingMeasureId, setEditingMeasureId] = useState<number | null>(null)
  const [measureRaciDraft, setMeasureRaciDraft] = useState<Record<number, RaciRowDraft[]>>({})
  const [savedMeasureRaci, setSavedMeasureRaci] = useState<Record<number, RaciRowDraft[]>>({})
  const [showArchivedMeasures, setShowArchivedMeasures] = useState(false)
  const [archivedMeasures, setArchivedMeasures] = useState<Measure[]>([])
  const [expandedMeasureId, setExpandedMeasureId] = useState<number | null>(null)
  // Measure results (KPI actuals): the measure whose results panel is open, and the version-level CSV import.
  const [resultsMeasureId, setResultsMeasureId] = useState<number | null>(null)
  const [versionImportOpen, setVersionImportOpen] = useState(false)

  // Approvers (explicit picker, separate from RACI)
  const [selectedApproverIds, setSelectedApproverIds] = useState<number[]>([])

  // Dialogs
  const [submitConfirm, setSubmitConfirm] = useState(false)
  const [approveConfirm, setApproveConfirm] = useState(false)
  const [returnConfirm, setReturnConfirm] = useState(false)
  const [rejectConfirm, setRejectConfirm] = useState(false)
  const [approveComment, setApproveComment] = useState('')

  const masterData = bootstrap?.masterData ?? {}
  const numericVersionId = Number(versionId)

  // ── Loading ───────────────────────────────────────────────────────────────
  /** Fetch the agreement and return this version (or null). */
  const fetchVersion = useCallback(async (signal?: AbortSignal) => {
    const detail = await api.getAgreement(Number(id), signal)
    const v = detail.versions.find((x) => x.agreementVersionId === numericVersionId) ?? null
    const active = detail.versions.find((x) => x.statusCode === 'ACTIVE' && x.agreementVersionId !== numericVersionId)
    return { agreement: detail.agreement, version: v, activeEffectiveFrom: toDateOnlyValue(active?.effectiveFrom) }
  }, [api, id, numericVersionId])

  // Initial load: fills every slice once.
  useEffect(() => {
    if (!id || !versionId) return
    const controller = new AbortController()
    setLoading(true)
    setLoadError(null)
    fetchVersion(controller.signal)
      .then(({ agreement: a, version: v, activeEffectiveFrom: activeFrom }) => {
        setAgreement(a)
        setActiveEffectiveFrom(activeFrom)
        setVersion(v)
        if (!v) return
        const form = toVersionForm(v)
        setVersionForm(form)
        setServiceIds(serviceIdsOf(v))
        setSavedVersion({ form, serviceIds: serviceIdsOf(v) })
        const raci = (v.raciAssignments ?? []).map(assignmentToDraft)
        setVersionRaci(raci)
        setSavedRaci(raci)
        const loadedParties = (v.parties ?? []).map(partyToDraft)
        setParties(loadedParties)
        setSavedParties(loadedParties)
        setMeasures(v.measures ?? [])
        setMeasureRaciDraft(measureDrafts(v.measures ?? []))
        setSavedMeasureRaci(measureDrafts(v.measures ?? []))
      })
      .catch((e) => {
        if (isAbortError(e)) return
        // 403 (agreement outside the user's team) and 404 are shown on the page itself.
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setLoadError(e.message)
        else setError((e as Error).message)
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [fetchVersion, id, versionId, setError])

  /** Refresh status, approvals and other read-only parts without touching any form being edited. */
  async function refreshStatus() {
    const { agreement: a, version: v, activeEffectiveFrom: activeFrom } = await fetchVersion()
    setAgreement(a)
    setActiveEffectiveFrom(activeFrom)
    if (v) setVersion(v)
    return v
  }

  /** Refresh the measure list; keeps unsaved RACI drafts of other measures. */
  async function refreshMeasures(resetDraftFor?: number) {
    const { items } = await api.listMeasures(numericVersionId)
    const list = items ?? []
    setMeasures(list)
    const fresh = measureDrafts(list)
    setSavedMeasureRaci(fresh)
    setMeasureRaciDraft((current) => {
      const next: Record<number, RaciRowDraft[]> = {}
      for (const m of list) {
        const mid = m.agreementMeasureId
        next[mid] = mid === resetDraftFor || !(mid in current) ? fresh[mid] : current[mid]
      }
      return next
    })
    if (showArchivedMeasures) await loadArchivedMeasures()
  }

  /** Archived measures of this version (the default list leaves them out). */
  async function loadArchivedMeasures() {
    const { items } = await api.listMeasures(numericVersionId, undefined, { includeArchived: true })
    setArchivedMeasures((items ?? []).filter((m) => m.archivedAt))
  }

  async function toggleArchivedMeasures() {
    if (showArchivedMeasures) {
      setShowArchivedMeasures(false)
      return
    }
    try {
      await loadArchivedMeasures()
      setShowArchivedMeasures(true)
    } catch (err) {
      notify((err as Error).message, 'error')
    }
  }

  /** Content edits in UNDER_REVIEW void the current approvals on the server: refresh them. */
  async function afterContentChange() {
    if (version?.statusCode === 'UNDER_REVIEW') await refreshStatus()
  }

  // ── Dirty guard ───────────────────────────────────────────────────────────
  const versionDirty = useMemo(() => {
    if (!versionForm || !savedVersion) return false
    return JSON.stringify(versionForm) !== JSON.stringify(savedVersion.form)
      || JSON.stringify([...serviceIds].sort()) !== JSON.stringify([...savedVersion.serviceIds].sort())
  }, [versionForm, serviceIds, savedVersion])
  const raciDirty = useMemo(() => JSON.stringify(versionRaci) !== JSON.stringify(savedRaci), [versionRaci, savedRaci])
  // Compare what would be sent, not row keys: removing and re-adding the same party is not a change.
  const partiesDirty = useMemo(
    () => JSON.stringify(parties.map(draftToParty)) !== JSON.stringify(savedParties.map(draftToParty)),
    [parties, savedParties],
  )
  const measureDirty = useMemo(() => JSON.stringify(measureForm) !== JSON.stringify(measureBaseline), [measureForm, measureBaseline])
  const dirtyMeasureRaciIds = useMemo(
    () => measures
      .map((m) => m.agreementMeasureId as number)
      .filter((mid) => JSON.stringify(measureRaciDraft[mid] ?? []) !== JSON.stringify(savedMeasureRaci[mid] ?? [])),
    [measures, measureRaciDraft, savedMeasureRaci],
  )
  const measureRaciDirty = dirtyMeasureRaciIds.length > 0
  const { guard } = useUnsavedChangesGuard(versionDirty || raciDirty || partiesDirty || measureDirty || measureRaciDirty)

  // ── Version save ──────────────────────────────────────────────────────────
  async function saveVersion(e: FormEvent) {
    e.preventDefault()
    if (!versionForm) return
    const errors: FieldErrors = {
      've-effective-from': dateOnlyError(versionForm.effectiveFrom) || undefined,
      've-review-due': dateOnlyError(versionForm.reviewDueDate) || undefined,
    }
    if (hasErrors(errors)) {
      // checkValidity fires "invalid" on the date fields, which makes them show their own message.
      versionFormRef.current?.checkValidity()
      requestAnimationFrame(() => focusFirstInvalid(versionFormRef.current))
      return
    }
    setBusy(true)
    try {
      await api.updateVersion(numericVersionId, {
        ...versionForm,
        effectiveFrom: versionForm.effectiveFrom || null,
        reviewDueDate: versionForm.reviewDueDate || null,
        ownerTeamId: versionForm.ownerTeamId ? Number(versionForm.ownerTeamId) : null,
        serviceIds,
      })
      // The form already holds what was saved: just move the saved baseline.
      setSavedVersion({ form: versionForm, serviceIds })
      setVersion((v) => (v ? { ...v, versionTitle: versionForm.versionTitle, effectiveFrom: versionForm.effectiveFrom || null, reviewDueDate: versionForm.reviewDueDate || null } : v))
      notify('Version saved.')
      await afterContentChange()
      void reloadBootstrap()
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  // ── RACI save ─────────────────────────────────────────────────────────────
  async function saveRaci() {
    setBusy(true)
    try {
      await api.updateRaci(numericVersionId, { assignments: versionRaci.map(draftRowToAssignment) })
      const v = await refreshStatus()
      const raci = (v?.raciAssignments ?? []).map(assignmentToDraft)
      setVersionRaci(raci)
      setSavedRaci(raci)
      notify('RACI saved.')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  // ── Parties save ──────────────────────────────────────────────────────────
  async function saveParties() {
    const problem = partyDraftProblem(parties)
    if (problem) {
      notify(problem, 'error')
      return
    }
    setBusy(true)
    try {
      await api.updateParties(numericVersionId, parties.map(draftToParty))
      const v = await refreshStatus()
      const fresh = (v?.parties ?? []).map(partyToDraft)
      setParties(fresh)
      setSavedParties(fresh)
      notify('Parties saved.')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  // ── Status transitions ────────────────────────────────────────────────────
  async function submitForReview() {
    const hasAccountableTeam = savedRaci.some((r) => r.roleCode === 'A' && r.stakeholderType === 'team' && r.entityId)
    if (!hasAccountableTeam || raciDirty) {
      setSubmitConfirm(false)
      notify('Add at least one Accountable (A) team row to the RACI and save it before submitting for review.', 'error')
      return
    }
    if (partiesDirty) {
      setSubmitConfirm(false)
      notify('Save the parties before submitting for review.', 'error')
      return
    }
    if (selectedApproverIds.length === 0) {
      setSubmitConfirm(false)
      notify('Select at least one approver before submitting for review.', 'error')
      return
    }
    // The server checks the saved effectiveFrom (422): it is required and may not
    // be earlier than the ACTIVE version's. Check the same here first.
    const savedEffectiveFrom = savedVersion?.form.effectiveFrom ?? ''
    const effectiveFromProblem = versionDirty
      ? 'Save the version fields before submitting for review.'
      : !savedEffectiveFrom
        ? 'Set and save an "Effective from" date before submitting for review.'
        : activeEffectiveFrom && savedEffectiveFrom < activeEffectiveFrom
          ? `"Effective from" may not be earlier than the active version's (${activeEffectiveFrom}).`
          : null
    if (effectiveFromProblem) {
      setSubmitConfirm(false)
      notify(effectiveFromProblem, 'error')
      if (!versionDirty) requestAnimationFrame(() => document.getElementById('ve-effective-from')?.focus())
      return
    }
    setBusy(true)
    try {
      await api.transitionStatus(numericVersionId, { statusCode: 'UNDER_REVIEW', approverUserIds: selectedApproverIds })
      await refreshStatus()
      void reloadBootstrap()
      notify('Submitted for review.')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
      setSubmitConfirm(false)
    }
  }

  async function decideApproval(decision: keyof typeof DECISION_LABEL) {
    setBusy(true)
    try {
      await api.decideApproval(numericVersionId, { decision, comment: approveComment.trim() || null })
      await refreshStatus()
      void reloadBootstrap()
      notify(`Decision recorded: ${DECISION_LABEL[decision]}.`)
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
      setApproveConfirm(false)
      setReturnConfirm(false)
      setRejectConfirm(false)
      setApproveComment('')
    }
  }

  // ── Measures ──────────────────────────────────────────────────────────────
  function startEditMeasure(m: Measure) {
    setEditingMeasureId(m.agreementMeasureId)
    setExpandedMeasureId(null)
    setMeasureErrors({})
    setMeasureFormError(null)
    const form = {
      measureCategoryId: m.measureCategoryId ? String(m.measureCategoryId) : '',
      measureName: m.measureName ?? '',
      measureDescription: m.measureDescription ?? '',
      measurementUnitId: m.measurementUnitId ? String(m.measurementUnitId) : '',
      targetValue: m.targetValue ?? '',
      thresholdValue: m.thresholdValue ?? '',
      higherIsBetter: directionChoice(m.higherIsBetter),
      formula: m.formula ?? '',
      measurementSource: m.measurementSource ?? '',
      measurementFrequencyId: m.measurementFrequencyId ? String(m.measurementFrequencyId) : '',
      reportingPeriod: m.reportingPeriod ?? '',
      sortOrder: String(m.sortOrder ?? 0),
    }
    setMeasureForm(form)
    setMeasureBaseline(form)
    requestAnimationFrame(() => {
      measureFormRef.current?.scrollIntoView({ block: 'start' })
      document.getElementById('ve-measure-name')?.focus()
    })
  }

  function cancelMeasureEdit() {
    setEditingMeasureId(null)
    setMeasureForm(emptyMeasureForm)
    setMeasureBaseline(emptyMeasureForm)
    setMeasureErrors({})
    setMeasureFormError(null)
  }

  async function submitMeasure(e: FormEvent) {
    e.preventDefault()
    setMeasureFormError(null)
    const errors: FieldErrors = {
      've-measure-name': measureForm.measureName.trim() ? undefined : 'Enter a measure name.',
      've-measure-sort': /^-?\d+$/.test(measureForm.sortOrder.trim() || '0') ? undefined : 'Enter a whole number.',
    }
    setMeasureErrors(errors)
    if (hasErrors(errors)) {
      requestAnimationFrame(() => focusFirstInvalid(measureFormRef.current))
      return
    }
    setBusy(true)
    const wasEditing = editingMeasureId
    try {
      const payload = {
        measureCategoryId: measureForm.measureCategoryId ? Number(measureForm.measureCategoryId) : null,
        measureName: measureForm.measureName.trim(),
        measureDescription: measureForm.measureDescription || null,
        measurementUnitId: measureForm.measurementUnitId ? Number(measureForm.measurementUnitId) : null,
        targetValue: measureForm.targetValue || null,
        thresholdValue: measureForm.thresholdValue || null,
        higherIsBetter: directionPayload(measureForm.higherIsBetter),
        formula: measureForm.formula || null,
        measurementSource: measureForm.measurementSource || null,
        measurementFrequencyId: measureForm.measurementFrequencyId ? Number(measureForm.measurementFrequencyId) : null,
        reportingPeriod: measureForm.reportingPeriod || null,
        sortOrder: measureForm.sortOrder ? Number(measureForm.sortOrder) : 0,
      }
      if (wasEditing) {
        await api.updateMeasure(numericVersionId, wasEditing, payload)
      } else {
        await api.createMeasure(numericVersionId, payload)
      }
      setMeasureForm(emptyMeasureForm)
      setMeasureBaseline(emptyMeasureForm)
      setEditingMeasureId(null)
      await refreshMeasures()
      await afterContentChange()
      notify(wasEditing ? 'Measure updated.' : 'Measure added.')
    } catch (err) {
      setMeasureFormError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function archiveMeasure(measureId: number, reason: string) {
    setBusy(true)
    try {
      await api.archiveMeasure(numericVersionId, measureId, reason)
      if (editingMeasureId === measureId) cancelMeasureEdit()
      await refreshMeasures()
      await afterContentChange()
      notify('Measure archived.')
      return true
    } catch (err) {
      notify((err as Error).message, 'error')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function restoreMeasure(measureId: number) {
    setBusy(true)
    try {
      await api.restoreMeasure(numericVersionId, measureId)
      await refreshMeasures()
      await afterContentChange()
      notify('Measure restored.')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function saveMeasureRaci(measureId: number) {
    const rows = measureRaciDraft[measureId] ?? []
    setBusy(true)
    try {
      await api.replaceMeasureRaci(numericVersionId, measureId, { assignments: rows.map(draftRowToAssignment) })
      await refreshMeasures(measureId)
      await afterContentChange()
      notify('Measure RACI saved.')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const { userMap } = useBootstrapMaps()

  if (loading) return <p role="status" className="p-8 text-center text-foreground">Loading…</p>
  if (loadError) {
    return (
      <div role="alert" className="mx-auto max-w-lg space-y-3 rounded-xl border border-danger bg-background-panel p-6 text-center text-foreground">
        <p className="font-semibold">This version can't be shown.</p>
        <p className="text-sm">{loadError}</p>
        <Link to="/agreements" className="inline-block text-sm underline underline-offset-2">Back to agreements</Link>
      </div>
    )
  }
  if (!versionForm || !version) return <p className="p-8 text-center text-foreground">Version not found.</p>

  const canEdit = EDITABLE_STATUSES.includes(version.statusCode) && !agreement?.archivedAt
  // Results can be read on any version past approval (a retired one may hold results
  // from before the approval rule); they are recorded only on approved versions.
  const hasResults = RECORDABLE_VERSION_STATUSES.includes(version.statusCode)
  const canRecord = isRecordableVersion(version) && !agreement?.archivedAt
  const underReview = version.statusCode === 'UNDER_REVIEW'
  const canSubmit = canEdit
  // Only an assigned approver with an open (pending, non-voided) approval may decide.
  const canDecide = underReview && !agreement?.archivedAt && currentUserId != null && (version.approvals ?? []).some(
    (a) => a.approverUserId === currentUserId && a.statusCode === 'PENDING' && !a.voidedAt,
  )
  // The server refuses self-approval (422) and archived approvers.
  const approverCandidates = (masterData.users ?? []).filter(
    (u) => u.userAccountId !== currentUserId && !u.archivedAt,
  )

  const clientName = bootstrap?.masterData?.clients?.find(
    (c) => c.clientId === agreement?.clientId,
  )?.clientName

  const patchVersion = (updates: Partial<VersionForm>) => setVersionForm((f) => (f ? { ...f, ...updates } : f))
  const patchMeasure = (updates: Partial<typeof emptyMeasureForm>) => setMeasureForm((f) => ({ ...f, ...updates }))
  const labelClass = 'block text-sm text-foreground'

  const commentField = (
    <div className="mt-3">
      <label htmlFor="ve-decision-comment" className={labelClass}>Comment (optional)</label>
      <Textarea id="ve-decision-comment" className="mt-1" value={approveComment} onChange={(e) => setApproveComment(e.target.value)} />
    </div>
  )

  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <li><Link to="/agreements" className="underline-offset-2 hover:underline">Agreements</Link></li>
          <li aria-hidden="true">→</li>
          <li><Link to={`/agreements/${id}`} className="underline-offset-2 hover:underline">{agreement?.agreementCode}</Link></li>
          <li aria-hidden="true">→</li>
          <li><span aria-current="page" className="font-medium">v{version.versionNumber} Editor</span></li>
        </ol>
      </nav>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold text-foreground">{agreement?.agreementCode} · {version.versionTitle}</h1>
        <StatusBadge status={version.statusCode} />
        {clientName && (
          <span className="text-sm text-foreground">Client: <span className="font-medium">{clientName}</span></span>
        )}
        <span className="text-sm text-foreground">
          Effective <span className="font-mono">{formatDateOnly(version.effectiveFrom)}</span>
          {' · '}Review due <span className="font-mono">{formatDateOnly(version.reviewDueDate)}</span>
        </span>
        {!canEdit && (
          <p className="rounded-md border border-warning bg-warning/10 px-2 py-1 text-xs text-foreground">
            {agreement?.archivedAt
              ? 'This agreement is archived, so the version is read-only. Restore the agreement to change it.'
              : `This version is read-only in status ${version.statusCode}.`}
          </p>
        )}
        {canEdit && underReview && (
          <p role="note" className="rounded-md border border-warning bg-warning/10 px-2 py-1 text-xs text-foreground">
            This version is under review. Saving any change resets the approvals and asks every approver to decide again.
          </p>
        )}
        <div className="ml-auto">
          <ExportButtons key={numericVersionId} versionId={numericVersionId} />
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_2fr_1fr]">
        {/* LEFT: version fields. The document body textarea (centre) belongs to this form too. */}
        <form
          id="ve-version-form"
          ref={versionFormRef}
          onSubmit={saveVersion}
          noValidate
          aria-labelledby="ve-version-heading"
          className="h-fit space-y-4 rounded-xl border border-border bg-background-panel p-5"
        >
          <h2 id="ve-version-heading" className="font-semibold text-foreground">Version Fields</h2>

          <div>
            <label htmlFor="ve-version-title" className={labelClass}>Version title</label>
            <Input id="ve-version-title" className="mt-1" value={versionForm.versionTitle} onChange={(e) => patchVersion({ versionTitle: e.target.value })} disabled={!canEdit} />
          </div>

          <div>
            <label htmlFor="ve-effective-from" className={labelClass}>Effective from (yyyy-MM-dd)</label>
            <DateOnlyInput id="ve-effective-from" className="mt-1" value={versionForm.effectiveFrom} onChange={(v) => patchVersion({ effectiveFrom: v })} disabled={!canEdit} />
          </div>

          <div>
            <label htmlFor="ve-review-due" className={labelClass}>Review due (yyyy-MM-dd)</label>
            <DateOnlyInput id="ve-review-due" className="mt-1" value={versionForm.reviewDueDate} onChange={(v) => patchVersion({ reviewDueDate: v })} disabled={!canEdit} />
          </div>

          <div>
            <label htmlFor="ve-owner-team" className={labelClass}>Owner Team</label>
            <Select id="ve-owner-team" className="mt-1" value={versionForm.ownerTeamId} onChange={(e) => patchVersion({ ownerTeamId: e.target.value })} disabled={!canEdit}>
              <option value="">None</option>
              {(masterData.internalTeams ?? []).map((t) => (
                <option key={t.internalTeamId} value={t.internalTeamId}>{t.teamName}</option>
              ))}
            </Select>
          </div>

          <div>
            <span id="ve-services-label" className={labelClass}>Services</span>
            <div className="mt-1">
              <ServiceMultiSelect labelledBy="ve-services-label" value={serviceIds} onChange={setServiceIds} disabled={!canEdit} />
            </div>
          </div>

          <div>
            <label htmlFor="ve-summary" className={labelClass}>Change summary</label>
            <Textarea id="ve-summary" className="mt-1" value={versionForm.summaryOfChanges} onChange={(e) => patchVersion({ summaryOfChanges: e.target.value })} disabled={!canEdit} />
          </div>

          {versionDirty && <p className="text-xs text-foreground">You have unsaved version changes.</p>}
          <Button type="submit" disabled={busy || !canEdit} className="w-full">Save Version</Button>
        </form>

        {/* CENTRE: document body */}
        <div className="flex flex-col space-y-3 rounded-xl border border-border bg-background-panel p-5">
          <label htmlFor="ve-document-body" className="font-semibold text-foreground">Document Body (Markdown)</label>
          <Textarea
            id="ve-document-body"
            form="ve-version-form"
            aria-describedby="ve-document-body-hint"
            className="min-h-[480px] flex-1 font-mono text-xs"
            value={versionForm.documentBody}
            onChange={(e) => patchVersion({ documentBody: e.target.value })}
            disabled={!canEdit}
          />
          <p id="ve-document-body-hint" className="text-xs text-foreground">Use "Save Version" (left column) to save document body changes.</p>
        </div>

        {/* RIGHT: parties, RACI + approvals */}
        <div className="space-y-5">
          <section aria-labelledby="ve-parties-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5">
            <h2 id="ve-parties-heading" className="font-semibold text-foreground">Parties</h2>
            <PartyBuilder draft={parties} onChange={setParties} onSave={saveParties} busy={busy} canEdit={canEdit} dirty={partiesDirty} />
            {partiesDirty && <p className="text-xs text-foreground">You have unsaved party changes.</p>}
          </section>

          <section aria-labelledby="ve-raci-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5">
            <h2 id="ve-raci-heading" className="font-semibold text-foreground">Version RACI</h2>
            <RaciBuilder draft={versionRaci} onChange={setVersionRaci} onSave={saveRaci} busy={busy} canEdit={canEdit} />
            {raciDirty && <p className="text-xs text-foreground">You have unsaved RACI changes.</p>}
          </section>

          <section aria-labelledby="ve-approvals-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="ve-approvals-heading" className="font-semibold text-foreground">Approvals</h2>
              {version.versionNumber > 1 && (
                <Link
                  to={`/agreements/${id}/compare?to=${version.agreementVersionId}`}
                  className="text-sm text-foreground underline underline-offset-2"
                >
                  What changed since the previous version?
                </Link>
              )}
            </div>

            {(version.approvals ?? []).length > 0 && (
              <ul className="space-y-2 pb-2">
                {(version.approvals ?? []).map((a) => (
                  <li key={a.agreementApprovalId} className="flex items-center justify-between gap-2 text-sm text-foreground">
                    <span>{userMap[a.approverUserId] ?? `user#${a.approverUserId}`}</span>
                    <StatusBadge status={a.statusCode} />
                  </li>
                ))}
              </ul>
            )}

            <div className="space-y-2 border-t border-border pt-3">
              {canSubmit && (
                <>
                  <fieldset className="space-y-1">
                    <legend className="text-xs font-medium text-foreground">Approvers<RequiredMark /></legend>
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-border bg-background p-2">
                      {approverCandidates.length === 0 && (
                        <p className="text-xs text-foreground">No other active users can approve this version.</p>
                      )}
                      {approverCandidates.map((u) => (
                        <label key={u.userAccountId} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked={selectedApproverIds.includes(u.userAccountId)}
                            onChange={(e) =>
                              setSelectedApproverIds((prev) =>
                                e.target.checked ? [...prev, u.userAccountId] : prev.filter((uid) => uid !== u.userAccountId),
                              )
                            }
                          />
                          {u.fullName}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Button className="w-full" disabled={busy} onClick={() => setSubmitConfirm(true)}>
                    {underReview ? 'Restart Review' : 'Submit for Review'}
                  </Button>
                </>
              )}
              {canDecide && (
                <>
                  <Button className="w-full" disabled={busy} onClick={() => setApproveConfirm(true)}>Approve</Button>
                  <Button variant="secondary" className="w-full" disabled={busy} onClick={() => setReturnConfirm(true)}>Return for Rework</Button>
                  <Button variant="danger" className="w-full" disabled={busy} onClick={() => setRejectConfirm(true)}>Reject</Button>
                </>
              )}
              {!canSubmit && !canDecide && (
                <p className="text-xs text-foreground">No workflow actions available in status {version.statusCode}.</p>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Attachments (all statuses: signed copies are uploaded after approval) */}
      <section aria-labelledby="ve-attachments-heading" className="space-y-3 rounded-xl border border-border bg-background-panel p-5">
        <h2 id="ve-attachments-heading" className="font-semibold text-foreground">Attachments</h2>
        {Number.isFinite(numericVersionId) && <AttachmentsPanel key={numericVersionId} versionId={numericVersionId} headingId="ve-attachments-heading" />}
      </section>

      {/* Measures */}
      <section aria-labelledby="ve-measures-heading" className="overflow-hidden rounded-xl border border-border bg-background-panel">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 id="ve-measures-heading" className="font-semibold text-foreground">Measures ({measures.length})</h2>
          {canRecord && measures.length > 0 && (
            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => setVersionImportOpen(true)}>
              Import results (CSV)
            </Button>
          )}
          {canEdit && (
            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" aria-pressed={showArchivedMeasures} onClick={() => void toggleArchivedMeasures()}>
              {showArchivedMeasures ? 'Hide archived' : 'Show archived'}
            </Button>
          )}
        </div>
        {measureRaciDirty && (
          <p className="border-b border-border px-5 py-2 text-xs text-foreground">
            You have unsaved measure RACI changes ({dirtyMeasureRaciIds.length}).
          </p>
        )}

        {measures.length > 0 && (
          <ul className="divide-y divide-border">
            {measures.map((m) => (
              <li key={m.agreementMeasureId}>
                <MeasureRow
                  measure={m}
                  canEdit={canEdit}
                  busy={busy}
                  expanded={expandedMeasureId === m.agreementMeasureId}
                  onToggle={() => setExpandedMeasureId((v) => (v === m.agreementMeasureId ? null : m.agreementMeasureId))}
                  onEdit={() => startEditMeasure(m)}
                  onArchive={(reason) => archiveMeasure(m.agreementMeasureId, reason)}
                  raciDraft={measureRaciDraft[m.agreementMeasureId] ?? []}
                  onRaciChange={(draft) => setMeasureRaciDraft((c) => ({ ...c, [m.agreementMeasureId]: draft }))}
                  onRaciSave={() => saveMeasureRaci(m.agreementMeasureId)}
                  onResults={hasResults ? () => setResultsMeasureId(m.agreementMeasureId) : undefined}
                />
              </li>
            ))}
          </ul>
        )}

        {canEdit && (
          <div className="border-t border-border px-5 py-5">
            <h3 id="ve-measure-form-heading" className="mb-4 font-semibold text-foreground">
              {editingMeasureId ? `Edit Measure #${editingMeasureId}` : 'Add Measure'}
            </h3>
            <form ref={measureFormRef} onSubmit={submitMeasure} noValidate aria-labelledby="ve-measure-form-heading" className="scroll-mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="ve-measure-name" className={labelClass}>Measure name<RequiredMark /></label>
                  <Input {...fieldA11y('ve-measure-name', measureErrors['ve-measure-name'])} className="mt-1" required value={measureForm.measureName} onChange={(e) => patchMeasure({ measureName: e.target.value })} />
                  <FieldError fieldId="ve-measure-name" message={measureErrors['ve-measure-name']} />
                </div>
                <div>
                  <label htmlFor="ve-measure-category" className={labelClass}>Category</label>
                  <Select id="ve-measure-category" className="mt-1" value={measureForm.measureCategoryId} onChange={(e) => patchMeasure({ measureCategoryId: e.target.value })}>
                    <option value="">None</option>
                    {(masterData.measureCategories ?? []).map((c) => (
                      <option key={c.measureCategoryId} value={c.measureCategoryId}>{c.categoryName}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="ve-measure-target" className={labelClass}>Target value</label>
                  <Input id="ve-measure-target" className="mt-1" value={measureForm.targetValue} onChange={(e) => patchMeasure({ targetValue: e.target.value })} placeholder="e.g. 99.9" />
                </div>
                <div>
                  <label htmlFor="ve-measure-threshold" className={labelClass}>Threshold value</label>
                  <Input id="ve-measure-threshold" className="mt-1" value={measureForm.thresholdValue} onChange={(e) => patchMeasure({ thresholdValue: e.target.value })} placeholder="e.g. 99.0" />
                </div>
                <div>
                  <label htmlFor="ve-measure-direction" className={labelClass}>Better when</label>
                  <Select
                    id="ve-measure-direction"
                    className="mt-1"
                    aria-describedby="ve-measure-direction-hint"
                    value={measureForm.higherIsBetter}
                    onChange={(e) => patchMeasure({ higherIsBetter: e.target.value as DirectionChoice })}
                  >
                    {DIRECTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                  <p id="ve-measure-direction-hint" className="mt-1 text-xs text-foreground">
                    Automatic: a threshold below the target means higher is better, above it lower is better.
                  </p>
                </div>
                <div>
                  <label htmlFor="ve-measure-unit" className={labelClass}>Unit</label>
                  <Select id="ve-measure-unit" className="mt-1" value={measureForm.measurementUnitId} onChange={(e) => patchMeasure({ measurementUnitId: e.target.value })}>
                    <option value="">None</option>
                    {(masterData.measurementUnits ?? []).map((u) => (
                      <option key={u.measurementUnitId} value={u.measurementUnitId}>{u.unitName}{u.unitSymbol ? ` (${u.unitSymbol})` : ''}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="ve-measure-frequency" className={labelClass}>Frequency</label>
                  <Select id="ve-measure-frequency" className="mt-1" value={measureForm.measurementFrequencyId} onChange={(e) => patchMeasure({ measurementFrequencyId: e.target.value })}>
                    <option value="">None</option>
                    {(masterData.measurementFrequencies ?? []).map((f) => (
                      <option key={f.measurementFrequencyId} value={f.measurementFrequencyId}>{f.frequencyName}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label htmlFor="ve-measure-period" className={labelClass}>Reporting period</label>
                  <Input id="ve-measure-period" className="mt-1" value={measureForm.reportingPeriod} onChange={(e) => patchMeasure({ reportingPeriod: e.target.value })} placeholder="e.g. Monthly" />
                </div>
                <div>
                  <label htmlFor="ve-measure-sort" className={labelClass}>Sort order</label>
                  <Input {...fieldA11y('ve-measure-sort', measureErrors['ve-measure-sort'])} inputMode="numeric" className="mt-1" value={measureForm.sortOrder} onChange={(e) => patchMeasure({ sortOrder: e.target.value })} />
                  <FieldError fieldId="ve-measure-sort" message={measureErrors['ve-measure-sort']} />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label htmlFor="ve-measure-description" className={labelClass}>Description</label>
                  <Input id="ve-measure-description" className="mt-1" value={measureForm.measureDescription} onChange={(e) => patchMeasure({ measureDescription: e.target.value })} />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label htmlFor="ve-measure-source" className={labelClass}>Measurement source</label>
                  <Input id="ve-measure-source" className="mt-1" value={measureForm.measurementSource} onChange={(e) => patchMeasure({ measurementSource: e.target.value })} placeholder="e.g. Monitoring dashboard" />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label htmlFor="ve-measure-formula" className={labelClass}>Formula</label>
                  <Textarea id="ve-measure-formula" className="mt-1 font-mono text-xs" value={measureForm.formula} onChange={(e) => patchMeasure({ formula: e.target.value })} placeholder="e.g. (uptime_minutes / total_minutes) * 100" />
                </div>
              </div>
              <FormStatus message={measureFormError} />
              <div className="flex gap-3">
                <Button type="submit" disabled={busy}>{editingMeasureId ? 'Update Measure' : 'Add Measure'}</Button>
                {(editingMeasureId || measureDirty) && (
                  <Button variant="secondary" onClick={cancelMeasureEdit}>Cancel</Button>
                )}
              </div>
            </form>
          </div>
        )}
        {!canEdit && measures.length === 0 && (
          <p className="px-5 py-4 text-sm text-foreground">No measures for this version.</p>
        )}

        {canEdit && showArchivedMeasures && (
          <div className="border-t border-border px-5 py-4">
            <h3 className="mb-2 text-sm font-semibold text-foreground">Archived measures ({archivedMeasures.length})</h3>
            {archivedMeasures.length === 0 ? (
              <p className="text-sm text-foreground">No archived measures.</p>
            ) : (
              <ul className="divide-y divide-border">
                {archivedMeasures.map((m) => (
                  <li key={m.agreementMeasureId} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm text-foreground">
                    <span>
                      <span className="font-medium">{m.measureName}</span>
                      {m.archivedReason && <span className="ml-2 text-xs">Reason: {m.archivedReason}</span>}
                    </span>
                    <Button variant="secondary" className="px-2.5 py-1.5 text-xs" disabled={busy} onClick={() => void restoreMeasure(m.agreementMeasureId)} aria-label={`Restore ${m.measureName}`}>
                      Restore
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={submitConfirm}
        title="Submit for review?"
        message={underReview
          ? 'This starts a new review round: the current approvals are voided and the selected approvers are asked to decide.'
          : 'This moves the version to UNDER_REVIEW and notifies the selected approvers. Save the RACI first.'}
        confirmLabel={underReview ? 'Restart Review' : 'Submit for Review'}
        pending={busy}
        onConfirm={submitForReview}
        onCancel={() => setSubmitConfirm(false)}
      />
      <ConfirmDialog
        open={approveConfirm}
        title="Approve this version?"
        message={
          <>
            <p>Your approval will be recorded. When every approver has approved, the version moves to APPROVED.</p>
            {commentField}
          </>
        }
        confirmLabel="Approve"
        pending={busy}
        onConfirm={() => decideApproval('APPROVED')}
        onCancel={() => { setApproveConfirm(false); setApproveComment('') }}
      />
      <ConfirmDialog
        open={returnConfirm}
        title="Return for rework?"
        message={
          <>
            <p>The review ends and the version goes back to its author (status REJECTED), who can edit it and submit it again.</p>
            {commentField}
          </>
        }
        confirmLabel="Return for Rework"
        pending={busy}
        onConfirm={() => decideApproval('RETURNED_FOR_REWORK')}
        onCancel={() => { setReturnConfirm(false); setApproveComment('') }}
      />
      <ConfirmDialog
        open={rejectConfirm}
        title="Reject this version?"
        message={
          <>
            <p>The version moves to REJECTED and this review ends. The author can revise it and submit it for a new review.</p>
            {commentField}
          </>
        }
        confirmLabel="Reject"
        danger
        pending={busy}
        onConfirm={() => decideApproval('REJECTED')}
        onCancel={() => { setRejectConfirm(false); setApproveComment('') }}
      />
      <MeasureResultsPanel measureId={resultsMeasureId} onClose={() => setResultsMeasureId(null)} />
      <SlideOver open={versionImportOpen} onClose={() => setVersionImportOpen(false)} title={`Import results: version ${version.versionNumber}`}>
        {versionImportOpen && (
          <ResultImport
            run={(csv, dryRun) => api.importVersionResults(numericVersionId, csv, dryRun)}
            showMeasureColumn
            template={VERSION_CSV_TEMPLATE}
            templateFileName={`results-version-${numericVersionId}.csv`}
            onImported={(count) => notify(`Imported ${count} result${count === 1 ? '' : 's'}.`)}
          />
        )}
      </SlideOver>
      {guard}
    </div>
  )
}

// ── Measure row ───────────────────────────────────────────────────────────────
function MeasureRow({ measure, canEdit, busy, expanded, onToggle, onEdit, onArchive, raciDraft, onRaciChange, onRaciSave, onResults }: {
  measure: Measure
  canEdit: boolean
  busy: boolean
  expanded: boolean
  onToggle: () => void
  onEdit: () => void
  onArchive: (reason: string) => Promise<boolean>
  raciDraft: RaciRowDraft[]
  onRaciChange: (draft: RaciRowDraft[]) => void
  onRaciSave: () => Promise<void>
  /** Opens the measure's results; absent when the version cannot have results. */
  onResults?: () => void
}) {
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [reason, setReason] = useState('')
  const raciId = useId()
  const reasonId = useId()

  async function confirmArchive() {
    if (await onArchive(reason.trim())) {
      setArchiveOpen(false)
      setReason('')
    }
  }

  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-4">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={raciId}
          aria-label={`RACI for ${measure.measureName}`}
          className="mt-0.5 rounded p-1 text-foreground hover:bg-muted"
        >
          <ChevronRight aria-hidden="true" className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-foreground">{measure.measureName}</h3>
            {measure.categoryName && (
              <span className="rounded border border-border bg-background px-1.5 py-0.5 text-xs text-foreground">{measure.categoryName}</span>
            )}
            {measure.frequencyName && <span className="text-xs text-foreground">{measure.frequencyName}</span>}
          </div>
          <div className="mt-1 flex flex-wrap gap-4 text-xs text-foreground">
            {measure.targetValue && <span>Target: <strong>{measure.targetValue}</strong>{measure.unitSymbol ? ` ${measure.unitSymbol}` : ''}</span>}
            {measure.thresholdValue && <span>Threshold: <strong>{measure.thresholdValue}</strong>{measure.unitSymbol ? ` ${measure.unitSymbol}` : ''}</span>}
            {measure.higherIsBetter != null && <span>{directionChoice(measure.higherIsBetter) === '1' ? 'Higher is better' : 'Lower is better'}</span>}
            {measure.reportingPeriod && <span>Period: {measure.reportingPeriod}</span>}
            {measure.measurementSource && <span>Source: {measure.measurementSource}</span>}
          </div>
          {measure.measureDescription && <p className="mt-1 text-xs text-foreground">{measure.measureDescription}</p>}
          {measure.formula && (
            <code className="mt-1 inline-block rounded bg-background px-2 py-0.5 font-mono text-xs text-foreground">{measure.formula}</code>
          )}
        </div>
        {onResults && (
          <Button variant="secondary" className="shrink-0 px-2.5 py-1.5 text-xs" onClick={onResults} aria-label={`Results for ${measure.measureName}`}>
            Results
          </Button>
        )}
        {canEdit && (
          <div className="flex shrink-0 gap-2">
            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={onEdit} aria-label={`Edit ${measure.measureName}`}>
              Edit
            </Button>
            <Button variant="secondary" className="border-danger px-2.5 py-1.5 text-xs" onClick={() => setArchiveOpen(true)} disabled={busy} aria-label={`Archive ${measure.measureName}`}>
              Archive
            </Button>
          </div>
        )}
      </div>

      <div id={raciId} hidden={!expanded} className="ml-6 mt-4 space-y-2 rounded-lg border border-border bg-background p-4">
        <h4 className="text-xs font-semibold text-foreground">Measure RACI</h4>
        {expanded && <RaciBuilder draft={raciDraft} onChange={onRaciChange} onSave={onRaciSave} busy={busy} canEdit={canEdit} />}
      </div>

      <ConfirmDialog
        open={archiveOpen}
        title="Archive measure?"
        message={
          <>
            <p>"{measure.measureName}" will be archived and removed from this version. It can be restored later.</p>
            <div className="mt-3">
              <label htmlFor={reasonId} className="block text-sm text-foreground">Reason<RequiredMark /></label>
              <Textarea id={reasonId} className="mt-1" required value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </>
        }
        confirmLabel="Archive"
        danger
        pending={busy}
        confirmDisabled={!reason.trim()}
        onConfirm={() => void confirmArchive()}
        onCancel={() => { setArchiveOpen(false); setReason('') }}
      />
    </div>
  )
}
