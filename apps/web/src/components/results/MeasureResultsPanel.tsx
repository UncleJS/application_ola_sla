// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useApp } from '../../context/useApp'
import { ApiError, isAbortError } from '../../lib/api'
import { addMonths, dateOnlyError, daysInMonth, formatDateParts, formatLocalDateTime, parseDateOnly, todayDateOnly } from '../../lib/format'
import { fieldA11y, focusFirstInvalid, hasErrors, type FieldErrors } from '../../lib/formErrors'
import { MEASURE_CSV_TEMPLATE, RESULT_STATUS_COLORS, formatPct, withUnit } from '../../lib/results'
import type { MeasureResults, ResultStatus } from '../../lib/types'
import { StatusBadge } from '../data/StatusBadge'
import { useToast } from '../feedback/toastContext'
import { ConfirmDialog } from '../layout/ConfirmDialog'
import { SlideOver } from '../layout/SlideOver'
import { Button } from '../ui/Button'
import { FieldError, FormStatus, RequiredMark } from '../ui/FieldError'
import { DateOnlyInput } from '../ui/DateOnlyInput'
import { Input } from '../ui/Input'
import { Textarea } from '../ui/Textarea'
import { ResultImport } from './ResultImport'
import { Sparkline } from './Sparkline'

const NOTES_MAX = 1000
const TREND_MAX = 24
const STATUSES: ResultStatus[] = ['MET', 'AT_RISK', 'BREACHED', 'NO_TARGET']

type Props = {
  /** null = closed. */
  measureId: number | null
  onClose: () => void
  /** Called after any change (record, archive, restore, import) so the page can refresh. Optional. */
  onChanged?: () => void
}

/** The previous calendar month as [first day, last day]. */
function previousMonth() {
  const today = parseDateOnly(todayDateOnly())!
  const { year, month } = addMonths(today.year, today.month, -1)
  return [formatDateParts({ year, month, day: 1 }), formatDateParts({ year, month, day: daysInMonth(year, month) })] as const
}

function messageOf(error: unknown) {
  return error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.'
}

export function MeasureResultsPanel({ measureId, onClose, onChanged }: Props) {
  const { api } = useApp()
  const { notify } = useToast()
  const formRef = useRef<HTMLFormElement>(null)
  const ids = useId()
  const startId = `${ids}-start`
  const endId = `${ids}-end`
  const actualId = `${ids}-actual`
  const notesId = `${ids}-notes`
  const reasonId = `${ids}-reason`

  const [data, setData] = useState<MeasureResults | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [importOpen, setImportOpen] = useState(false)

  const [defaults] = useState(previousMonth)
  const [periodStart, setPeriodStart] = useState(defaults[0])
  const [periodEnd, setPeriodEnd] = useState(defaults[1])
  const [actual, setActual] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formProblem, setFormProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [archiveTarget, setArchiveTarget] = useState<{ id: number; period: string } | null>(null)
  const [reason, setReason] = useState('')
  const [actionProblem, setActionProblem] = useState<string | null>(null)

  const reload = useCallback(() => setReloadKey((k) => k + 1), [])

  // Reset everything when the measure changes, during render so the previous
  // measure's data is never painted under the new id.
  const [shownMeasureId, setShownMeasureId] = useState(measureId)
  if (shownMeasureId !== measureId) {
    setShownMeasureId(measureId)
    setData(null)
    setLoadError(null)
    setShowArchived(false)
    setImportOpen(false)
    setActual('')
    setNotes('')
    setErrors({})
    setFormProblem(null)
    setActionProblem(null)
    setArchiveTarget(null)
    setReason('')
    const [start, end] = previousMonth()
    setPeriodStart(start)
    setPeriodEnd(end)
  }

  useEffect(() => {
    if (measureId == null) return
    const controller = new AbortController()
    setLoading(true)
    api
      .getMeasureResults(measureId, controller.signal, { includeArchived: showArchived })
      .then((result) => {
        setData(result)
        setLoadError(null)
      })
      .catch((error) => {
        if (isAbortError(error)) return
        setLoadError(messageOf(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [api, measureId, showArchived, reloadKey])

  const measure = data?.measure
  const unit = measure?.unitSymbol ?? null
  const items = data?.items ?? []
  const active = items.filter((r) => !r.archivedAt)
  const canRecord = measure?.canRecord === true

  const counts: Record<ResultStatus, number> = { MET: 0, AT_RISK: 0, BREACHED: 0, NO_TARGET: 0 }
  for (const r of active) counts[r.statusCode] += 1
  const assessed = counts.MET + counts.AT_RISK + counts.BREACHED
  const compliance = assessed ? ((counts.MET + counts.AT_RISK) / assessed) * 100 : null

  const trend = [...active].reverse().slice(-TREND_MAX)
  const target = measure?.targetValue != null && measure.targetValue !== '' ? Number(measure.targetValue) : null

  function changed() {
    reload()
    onChanged?.()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (measureId == null || busy) return
    const next: FieldErrors = {}
    next.periodStart = dateOnlyError(periodStart, true) || undefined
    next.periodEnd = dateOnlyError(periodEnd, true) || undefined
    if (!next.periodStart && !next.periodEnd && periodEnd < periodStart) next.periodEnd = 'The period end must be on or after the period start.'
    const value = actual.trim()
    if (!/^-?\d+(\.\d+)?$/.test(value)) next.actual = 'Enter a number such as 99.5.'
    if (notes.length > NOTES_MAX) next.notes = `Notes can be at most ${NOTES_MAX} characters.`
    setErrors(next)
    setFormProblem(null)
    if (hasErrors(next)) {
      setFormProblem('Fix the highlighted fields and try again.')
      requestAnimationFrame(() => focusFirstInvalid(formRef.current))
      return
    }
    setBusy(true)
    try {
      await api.createMeasureResult(measureId, { periodStart, periodEnd, actualValue: value, notes: notes.trim() || null })
      setActual('')
      setNotes('')
      notify('Result recorded', 'success')
      changed()
    } catch (error) {
      setFormProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  async function confirmArchive() {
    if (measureId == null || !archiveTarget || !reason.trim()) return
    setBusy(true)
    setActionProblem(null)
    try {
      await api.archiveMeasureResult(measureId, archiveTarget.id, reason.trim())
      setArchiveTarget(null)
      setReason('')
      notify('Result archived', 'success')
      changed()
    } catch (error) {
      setArchiveTarget(null)
      setReason('')
      setActionProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  async function restore(resultId: number) {
    if (measureId == null) return
    setBusy(true)
    setActionProblem(null)
    try {
      await api.restoreMeasureResult(measureId, resultId)
      notify('Result restored', 'success')
      changed()
    } catch (error) {
      setActionProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SlideOver
      open={measureId != null}
      onClose={onClose}
      title={measure ? `Results: ${measure.measureName}` : 'Results'}
      className="w-[min(64rem,100dvw)]!"
    >
      {measureId != null && (
        <div className="space-y-6 text-foreground">
          {loadError && <p role="alert" className="rounded-md border border-danger bg-danger/10 px-3 py-2 text-sm">{loadError}</p>}
          {loading && !data && <p role="status" className="text-sm">Loading results…</p>}

          {measure && (
            <>
              <section aria-labelledby={`${ids}-info`} className="space-y-1 text-sm">
                <h3 id={`${ids}-info`} className="text-base font-semibold">Measure</h3>
                <p>Target: <strong>{withUnit(measure.targetValue, unit)}</strong> · Threshold: <strong>{withUnit(measure.thresholdValue, unit)}</strong></p>
                <p>
                  {measure.effectiveHigherIsBetter ? 'Higher is better' : 'Lower is better'}
                  {measure.higherIsBetter == null ? ' (automatic)' : ''}
                </p>
                <p className="flex items-center gap-2">Version {measure.versionNumber} <StatusBadge status={measure.versionStatusCode} /></p>
              </section>

              <section aria-labelledby={`${ids}-summary`} className="space-y-2">
                <h3 id={`${ids}-summary`} className="text-base font-semibold">Summary</h3>
                <ul className="flex flex-wrap items-center gap-3 text-sm">
                  {STATUSES.map((s) => (
                    <li key={s} className="flex items-center gap-1.5"><StatusBadge status={s} /> <span>{counts[s]}</span></li>
                  ))}
                  <li>Compliance: <strong>{formatPct(compliance)}</strong></li>
                </ul>
                {trend.length > 0 && (
                  <Sparkline
                    values={trend.map((r) => Number(r.actualValue))}
                    colors={trend.map((r) => RESULT_STATUS_COLORS[r.statusCode])}
                    reference={target != null && Number.isFinite(target) ? target : null}
                    width={320}
                    height={56}
                    label={`Actual values for the last ${trend.length} ${trend.length === 1 ? 'period' : 'periods'}; dashed line is the target`}
                  />
                )}
              </section>

              {!canRecord && (
                <p className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
                  Results can be recorded once the version is approved (status APPROVED, ACTIVE or SUPERSEDED, or RETIRED after approval) and the measure and agreement are not archived.
                </p>
              )}

              {canRecord && (
                <section aria-labelledby={`${ids}-add`} className="space-y-3">
                  <h3 id={`${ids}-add`} className="text-base font-semibold">Record a result</h3>
                  <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor={startId} className="block text-sm font-medium">Period start<RequiredMark /></label>
                        <DateOnlyInput {...fieldA11y(startId, errors.periodStart)} className="mt-1" required value={periodStart} onChange={setPeriodStart} />
                        <FieldError fieldId={startId} message={errors.periodStart} />
                      </div>
                      <div>
                        <label htmlFor={endId} className="block text-sm font-medium">Period end<RequiredMark /></label>
                        <DateOnlyInput {...fieldA11y(endId, errors.periodEnd)} className="mt-1" required value={periodEnd} onChange={setPeriodEnd} />
                        <FieldError fieldId={endId} message={errors.periodEnd} />
                      </div>
                      <div>
                        <label htmlFor={actualId} className="block text-sm font-medium">Actual value{unit ? ` (${unit})` : ''}<RequiredMark /></label>
                        <Input {...fieldA11y(actualId, errors.actual)} className="mt-1" inputMode="decimal" autoComplete="off" required value={actual} onChange={(e) => setActual(e.target.value)} />
                        <FieldError fieldId={actualId} message={errors.actual} />
                      </div>
                    </div>
                    <div>
                      <label htmlFor={notesId} className="block text-sm font-medium">Notes</label>
                      <Textarea {...fieldA11y(notesId, errors.notes)} className="mt-1 min-h-16" maxLength={NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />
                      <FieldError fieldId={notesId} message={errors.notes} />
                    </div>
                    <FormStatus message={formProblem} />
                    <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Record result'}</Button>
                  </form>
                </section>
              )}

              {canRecord && (
                <section aria-labelledby={`${ids}-import`} className="space-y-3">
                  <h3 id={`${ids}-import`} className="text-base font-semibold">Import results</h3>
                  <Button variant="secondary" aria-expanded={importOpen} aria-controls={`${ids}-import-body`} onClick={() => setImportOpen((o) => !o)}>
                    Import CSV
                  </Button>
                  {importOpen && (
                    <div id={`${ids}-import-body`}>
                      <ResultImport
                        run={(csv, dryRun) => api.importMeasureResults(measureId, csv, dryRun)}
                        showMeasureColumn={false}
                        template={MEASURE_CSV_TEMPLATE}
                        templateFileName={`results-${measureId}.csv`}
                        onImported={changed}
                      />
                    </div>
                  )}
                </section>
              )}

              <section aria-labelledby={`${ids}-list`} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 id={`${ids}-list`} className="text-base font-semibold">Recorded results</h3>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                    Show archived
                  </label>
                </div>
                {actionProblem && <p role="alert" className="rounded-md border border-danger bg-danger/10 px-3 py-2 text-sm">{actionProblem}</p>}
                {items.length === 0 ? (
                  <p className="text-sm">No results recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full border-collapse text-left text-sm">
                      <caption className="sr-only">Recorded results for {measure.measureName}, newest first</caption>
                      <thead className="bg-muted">
                        <tr>
                          <th scope="col" className="px-3 py-2">Period</th>
                          <th scope="col" className="px-3 py-2">Actual</th>
                          <th scope="col" className="px-3 py-2">Status</th>
                          <th scope="col" className="px-3 py-2">Notes</th>
                          <th scope="col" className="px-3 py-2">Recorded</th>
                          {canRecord && <th scope="col" className="px-3 py-2">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((r) => {
                          const period = `${r.periodStart} – ${r.periodEnd}`
                          const archived = r.archivedAt != null
                          return (
                            <tr key={r.agreementMeasureResultId} className={`border-t border-border align-top ${archived ? 'bg-muted' : ''}`}>
                              <td className="whitespace-nowrap px-3 py-2 font-mono">{period}</td>
                              <td className="px-3 py-2">{withUnit(r.actualValue, unit)}</td>
                              <td className="px-3 py-2"><StatusBadge status={r.statusCode} /></td>
                              <td className="px-3 py-2">
                                {r.notes ?? '—'}
                                {archived && <p className="mt-1 italic">Archived {formatLocalDateTime(r.archivedAt)} — {r.archivedReason ?? 'no reason given'}</p>}
                              </td>
                              <td className="px-3 py-2">
                                <div>{r.recordedByName ?? `user#${r.recordedByUserId}`}</div>
                                <div className="font-mono text-xs">{formatLocalDateTime(r.createdAt)}</div>
                              </td>
                              {canRecord && (
                                <td className="px-3 py-2">
                                  {archived ? (
                                    <Button variant="secondary" disabled={busy} aria-label={`Restore result ${period}`} onClick={() => void restore(r.agreementMeasureResultId)}>Restore</Button>
                                  ) : (
                                    <Button variant="secondary" disabled={busy} aria-label={`Archive result ${period}`} onClick={() => { setReason(''); setArchiveTarget({ id: r.agreementMeasureResultId, period }) }}>Archive</Button>
                                  )}
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          <ConfirmDialog
            open={archiveTarget != null}
            title="Archive result?"
            message={
              <>
                <p>The result for {archiveTarget?.period} will be removed from the summary and compliance figures. It can be restored later.</p>
                <div className="mt-3">
                  <label htmlFor={reasonId} className="block text-sm text-foreground">Reason<RequiredMark /></label>
                  <Textarea id={reasonId} className="mt-1" required maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
              </>
            }
            confirmLabel="Archive"
            danger
            pending={busy}
            confirmDisabled={!reason.trim()}
            onConfirm={() => void confirmArchive()}
            onCancel={() => { setArchiveTarget(null); setReason('') }}
          />
        </div>
      )}
    </SlideOver>
  )
}
