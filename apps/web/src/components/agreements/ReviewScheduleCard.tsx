// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useState, type FormEvent } from 'react'
import { ApiError } from '../../lib/api'
import { CalendarClock } from 'lucide-react'
import { useApp } from '../../context/useApp'
import { useToast } from '../feedback/toastContext'
import { ConfirmDialog } from '../layout/ConfirmDialog'
import { Button } from '../ui/Button'
import { DateOnlyInput } from '../ui/DateOnlyInput'
import { FormStatus } from '../ui/FieldError'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { formatDateOnly, toDateOnlyValue } from '../../lib/format'
import {
  COMMON_REVIEW_FREQUENCIES,
  COMPLETE_WINDOW_DAYS,
  daysBetween,
  describeDaysUntil,
  describeFrequency,
  REVIEW_FREQUENCY_MAX,
  REVIEW_FREQUENCY_MIN,
  reviewBucket,
  reviewScheduleProblem,
  utcToday,
  type ReviewScheduleForm,
} from '../../lib/reviews'
import type { AgreementDetail, ReviewSchedule } from '../../lib/types'

interface ReviewScheduleCardProps {
  agreementId: number
  schedule: ReviewSchedule | null
  /** The review due date of the current version, used when there is no schedule. */
  versionReviewDueDate?: string | null
  /** Mirrors the API's permission check; the server still decides. */
  canManage: boolean
  /** Archived agreements are read-only. */
  readOnly: boolean
  teamMap: Record<number, string>
  onSaved: (detail: AgreementDetail) => void
  /** Called when the server reports the page is stale (409), to reload the agreement. */
  onStale?: () => void
}

const NOTES_MAX = 1000

function toForm(schedule: ReviewSchedule | null): ReviewScheduleForm {
  return {
    frequency: String(schedule?.reviewFrequencyMonths ?? 12),
    nextReviewDate: toDateOnlyValue(schedule?.nextReviewDate),
    ownerTeamId: schedule?.reviewOwnerTeamId != null ? String(schedule.reviewOwnerTeamId) : '',
  }
}

/** The agreement's review cadence: how often it is reviewed, when next, and by whom. */
export function ReviewScheduleCard({ agreementId, schedule, versionReviewDueDate, canManage, readOnly, teamMap, onSaved, onStale }: ReviewScheduleCardProps) {
  const { api, entityOptions } = useApp()
  const { notify } = useToast()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<ReviewScheduleForm>(() => toForm(schedule))
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [notes, setNotes] = useState('')

  const editable = canManage && !readOnly
  const days = schedule ? daysBetween(utcToday(), toDateOnlyValue(schedule.nextReviewDate)) : null
  const bucket = reviewBucket(days)
  const teamOptions = entityOptions('team')
  const ownerMissing = form.ownerTeamId !== '' && !teamOptions.some((opt) => opt.id === form.ownerTeamId)
  // The form only shows while editing is allowed (archiving the agreement closes it).
  const showForm = editing && editable
  const canComplete = schedule != null && days != null && days <= COMPLETE_WINDOW_DAYS
  // The API sends the team's name, so an archived team is still named.
  const ownerTeamLabel = (id: number) => {
    const name = schedule?.reviewOwnerTeamId === id ? schedule.reviewOwnerTeamName : null
    return name ?? teamMap[id] ?? `team#${id}`
  }

  function startEdit() {
    setForm(toForm(schedule))
    setProblem(null)
    setEditing(true)
  }

  async function run(action: () => Promise<AgreementDetail>, message: string) {
    setBusy(true)
    try {
      onSaved(await action())
      notify(message)
      return true
    } catch (e) {
      notify((e as Error).message, 'error')
      if (e instanceof ApiError && e.status === 409) onStale?.()
      return false
    } finally {
      setBusy(false)
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    const formProblem = reviewScheduleProblem(form)
    if (formProblem) return setProblem(formProblem)
    setProblem(null)
    setBusy(true)
    try {
      onSaved(await api.saveReviewSchedule(agreementId, {
        reviewFrequencyMonths: Number(form.frequency.trim()),
        nextReviewDate: form.nextReviewDate,
        reviewOwnerTeamId: form.ownerTeamId ? Number(form.ownerTeamId) : null,
      }))
      setEditing(false)
      notify('Review schedule saved.')
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function handleComplete() {
    const ok = await run(() => api.completeReview(agreementId, toDateOnlyValue(schedule!.nextReviewDate), notes.trim() || null), 'Review recorded. The next review date has moved on.')
    if (ok) {
      setCompleteOpen(false)
      setNotes('')
    }
  }

  async function handleRemove() {
    const ok = await run(() => api.removeReviewSchedule(agreementId), 'Review schedule removed.')
    if (ok) setRemoveOpen(false)
  }

  const accent = bucket === 'overdue' ? 'border-danger' : bucket ? 'border-warning' : 'border-border'

  return (
    <section aria-labelledby="review-schedule-heading" className={`rounded-xl border bg-background-panel p-5 ${schedule ? accent : 'border-border'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="review-schedule-heading" className="flex items-center gap-2 font-semibold text-foreground">
          <CalendarClock aria-hidden="true" className="h-4 w-4" />
          Review schedule
        </h2>
        {editable && !showForm && (
          <div className="flex flex-wrap gap-2">
            {canComplete && (
              <Button onClick={() => setCompleteOpen(true)} disabled={busy}>Mark review complete</Button>
            )}
            <Button variant="secondary" onClick={startEdit} disabled={busy}>{schedule ? 'Edit' : 'Set up schedule'}</Button>
            {schedule && (
              <Button variant="danger" onClick={() => setRemoveOpen(true)} disabled={busy}>Remove</Button>
            )}
          </div>
        )}
      </div>

      {showForm ? (
        <form className="mt-4 grid gap-4 sm:grid-cols-3" onSubmit={handleSave} noValidate>
          <div>
            <label htmlFor="review-frequency" className="mb-1 block text-sm text-foreground">Frequency (months)</label>
            <Input
              id="review-frequency"
              inputMode="numeric"
              list="review-frequency-options"
              value={form.frequency}
              disabled={busy}
              aria-describedby="review-frequency-hint"
              onChange={(e) => setForm({ ...form, frequency: e.target.value })}
            />
            <datalist id="review-frequency-options">
              {COMMON_REVIEW_FREQUENCIES.map((months) => <option key={months} value={months}>{describeFrequency(months)}</option>)}
            </datalist>
            <p id="review-frequency-hint" className="mt-1 text-xs text-foreground">{REVIEW_FREQUENCY_MIN}–{REVIEW_FREQUENCY_MAX}, e.g. 12 for yearly.</p>
          </div>
          <div>
            <label htmlFor="review-next-date" className="mb-1 block text-sm text-foreground">Next review (yyyy-MM-dd)</label>
            <DateOnlyInput
              id="review-next-date"
              value={form.nextReviewDate}
              disabled={busy}
              required
              onChange={(value) => setForm({ ...form, nextReviewDate: value })}
            />
          </div>
          <div>
            <label htmlFor="review-owner-team" className="mb-1 block text-sm text-foreground">Review owner team (optional)</label>
            <Select
              id="review-owner-team"
              value={form.ownerTeamId}
              disabled={busy}
              onChange={(e) => setForm({ ...form, ownerTeamId: e.target.value })}
            >
              <option value="">None</option>
              {/* An archived team is not in the master data list (or the list is still loading): keep it visible. */}
              {ownerMissing && (
                <option value={form.ownerTeamId} disabled>
                  {ownerTeamLabel(Number(form.ownerTeamId))}{schedule?.reviewOwnerTeamArchived || teamOptions.length > 0 ? ' (archived)' : ''}
                </option>
              )}
              {teamOptions.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
            </Select>
          </div>
          <div className="sm:col-span-3">
            <FormStatus message={problem} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-3">
            <Button variant="secondary" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save schedule'}</Button>
          </div>
        </form>
      ) : schedule ? (
        <dl className="mt-4 grid gap-4 text-sm text-foreground sm:grid-cols-4">
          <div>
            <dt className="text-xs">Next review</dt>
            <dd className="mt-0.5">
              <span className="font-mono">{formatDateOnly(schedule.nextReviewDate)}</span>
              {days != null && <span className="block text-xs font-semibold">{describeDaysUntil(days)}</span>}
            </dd>
          </div>
          <div>
            <dt className="text-xs">Frequency</dt>
            <dd className="mt-0.5">{describeFrequency(schedule.reviewFrequencyMonths)}</dd>
          </div>
          <div>
            <dt className="text-xs">Owner team</dt>
            <dd className="mt-0.5">
              {schedule.reviewOwnerTeamId != null ? (
                <>
                  {ownerTeamLabel(schedule.reviewOwnerTeamId)}
                  {schedule.reviewOwnerTeamArchived ? ' (archived)' : ''}
                </>
              ) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs">Last reviewed</dt>
            <dd className="mt-0.5 font-mono">{formatDateOnly(schedule.lastReviewedDate)}</dd>
          </div>
        </dl>
      ) : (
        <p className="mt-3 text-sm text-foreground">
          No review schedule.{' '}
          {versionReviewDueDate
            ? <>The dashboard uses the current version's review due date, <span className="font-mono">{formatDateOnly(versionReviewDueDate)}</span>.</>
            : 'Set one up to see this agreement on the dashboard when its review is due.'}
        </p>
      )}

      <ConfirmDialog
        open={completeOpen}
        title="Mark review complete?"
        pending={busy}
        confirmLabel="Record review"
        confirmDisabled={[...notes].length > NOTES_MAX}
        message={
          <>
            <p>
              Records today (UTC) as the last review date and moves the next review on by{' '}
              {schedule ? `${schedule.reviewFrequencyMonths} ${schedule.reviewFrequencyMonths === 1 ? 'month' : 'months'}` : 'the frequency'}.
            </p>
            <label htmlFor="review-complete-notes" className="mt-3 block text-sm">Notes (optional, kept in the audit trail)</label>
            <Input id="review-complete-notes" className="mt-1" value={notes} disabled={busy} onChange={(e) => setNotes(e.target.value)} />
            {[...notes].length > NOTES_MAX && <p role="alert" className="mt-1 text-xs text-foreground">At most {NOTES_MAX} characters.</p>}
          </>
        }
        onConfirm={handleComplete}
        onCancel={() => { setCompleteOpen(false); setNotes('') }}
      />

      <ConfirmDialog
        open={removeOpen}
        title="Remove review schedule?"
        danger
        pending={busy}
        confirmLabel="Remove"
        message={<p>The schedule is kept in the history, and the dashboard falls back to the versions' review due dates.</p>}
        onConfirm={handleRemove}
        onCancel={() => setRemoveOpen(false)}
      />
    </section>
  )
}
