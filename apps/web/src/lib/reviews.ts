// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
//
// Review schedules: form checks and the dashboard's due-review buckets.
// Review dates are UTC calendar dates, so "today" here is the UTC date too.

import { dateOnlyError, formatDateParts, parseDateOnly } from './format'

/** Mirrors the API limits; the server decides. */
export const REVIEW_FREQUENCY_MIN = 1
export const REVIEW_FREQUENCY_MAX = 120
export const REVIEW_DATE_MIN = '2000-01-01'
export const REVIEW_DATE_MAX = '2999-12-31'

/** A review can be recorded once it is due within this many days (mirrors the API). */
export const COMPLETE_WINDOW_DAYS = 90

/** Frequencies offered first in the form; any whole number in range is accepted. */
export const COMMON_REVIEW_FREQUENCIES = [1, 3, 6, 12, 24, 36]

export type ReviewBucket = 'overdue' | 'due30' | 'due90'

export const REVIEW_BUCKETS: { key: ReviewBucket; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'due30', label: 'Due within 30 days' },
  { key: 'due90', label: 'Due within 90 days' },
]

/** Today's UTC calendar date as yyyy-MM-dd. */
export function utcToday(now = new Date()) {
  return formatDateParts({ year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() })
}

/** Whole days from `from` to `to` (both yyyy-MM-dd), or null when either is not a real date. */
export function daysBetween(from: string, to: string): number | null {
  const a = parseDateOnly(from)
  const b = parseDateOnly(to)
  if (!a || !b) return null
  const ms = Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)
  return Math.round(ms / 86_400_000)
}

/** The bucket for a number of days until a review, or null when it is further away than 90 days. */
export function reviewBucket(days: number | string | null | undefined): ReviewBucket | null {
  if (days === null || days === undefined || days === '') return null
  const n = Number(days)
  if (!Number.isFinite(n)) return null
  if (n < 0) return 'overdue'
  if (n <= 30) return 'due30'
  if (n <= 90) return 'due90'
  return null
}

/** Split due-review rows into the dashboard buckets, keeping their order. */
export function bucketDueReviews<T extends { days_until_review?: number | string | null }>(rows: readonly T[]) {
  const buckets: Record<ReviewBucket, T[]> = { overdue: [], due30: [], due90: [] }
  for (const row of rows) {
    const bucket = reviewBucket(row.days_until_review)
    if (bucket) buckets[bucket].push(row)
  }
  return buckets
}

/** "Overdue by 3 days", "Due today", "Due in 1 day". */
export function describeDaysUntil(days: number | string | null | undefined) {
  if (days === null || days === undefined || days === '') return ''
  const n = Number(days)
  if (!Number.isFinite(n)) return ''
  if (n === 0) return 'Due today'
  const count = Math.abs(n)
  const unit = count === 1 ? 'day' : 'days'
  return n < 0 ? `Overdue by ${count} ${unit}` : `Due in ${count} ${unit}`
}

/** "Every month", "Every 6 months", "Every year", "Every 2 years". */
export function describeFrequency(months: number) {
  if (months === 1) return 'Every month'
  if (months % 12 === 0) return months === 12 ? 'Every year' : `Every ${months / 12} years`
  return `Every ${months} months`
}

export type ReviewScheduleForm = { frequency: string; nextReviewDate: string; ownerTeamId: string }

/** Error text for the schedule form, or null when it can be saved. */
export function reviewScheduleProblem(form: ReviewScheduleForm): string | null {
  const frequency = form.frequency.trim()
  if (!/^\d+$/.test(frequency) || Number(frequency) < REVIEW_FREQUENCY_MIN || Number(frequency) > REVIEW_FREQUENCY_MAX) {
    return `The frequency must be a whole number of months from ${REVIEW_FREQUENCY_MIN} to ${REVIEW_FREQUENCY_MAX}.`
  }
  const dateError = dateOnlyError(form.nextReviewDate, true)
  if (dateError) return `Next review date: ${dateError}`
  if (form.nextReviewDate < REVIEW_DATE_MIN || form.nextReviewDate > REVIEW_DATE_MAX) {
    return `The next review date must be between ${REVIEW_DATE_MIN} and ${REVIEW_DATE_MAX}.`
  }
  return null
}
