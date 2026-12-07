// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { isValidIsoDate } from '../lib/validation'

/** Review frequency limits, in months (1 month to 10 years). */
export const REVIEW_FREQUENCY_MIN = 1
export const REVIEW_FREQUENCY_MAX = 120

/** Next review dates outside this window are almost certainly typos. */
export const REVIEW_DATE_MIN = '2000-01-01'
export const REVIEW_DATE_MAX = '2999-12-31'

/** Error text for a review frequency, or null when it is acceptable. */
export function reviewFrequencyProblem(months: unknown): string | null {
  if (typeof months !== 'number' || !Number.isInteger(months) || months < REVIEW_FREQUENCY_MIN || months > REVIEW_FREQUENCY_MAX) {
    return `The review frequency must be a whole number of months from ${REVIEW_FREQUENCY_MIN} to ${REVIEW_FREQUENCY_MAX}.`
  }
  return null
}

/** Error text for a next review date, or null when it is acceptable. */
export function reviewDateProblem(value: unknown): string | null {
  if (!isValidIsoDate(value)) return 'The next review date must be a valid date in yyyy-MM-dd format.'
  // yyyy-MM-dd strings compare correctly as text.
  if (value < REVIEW_DATE_MIN || value > REVIEW_DATE_MAX) {
    return `The next review date must be between ${REVIEW_DATE_MIN} and ${REVIEW_DATE_MAX}.`
  }
  return null
}

/** A review can be recorded once its next review date is at most this many days away. */
export const COMPLETE_WINDOW_DAYS = 90

const parts = (value: string) => value.split('-').map(Number) as [number, number, number]
const pad = (n: number, width = 2) => String(n).padStart(width, '0')
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** Whole days from `from` to `to` (both yyyy-MM-dd). */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = parts(from)
  const [ty, tm, td] = parts(to)
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000)
}

/**
 * Move a date on by whole months, landing on `anchorDay` or the month's last
 * day when it is shorter. The anchor keeps a 31st schedule on month ends
 * (01-31 → 02-28 → 03-31) instead of drifting to the 28th.
 */
export function addMonthsAnchored(date: string, months: number, anchorDay: number): string {
  const [year, month] = parts(date)
  const index = year * 12 + (month - 1) + months
  const y = Math.floor(index / 12)
  const m = (index % 12) + 1
  return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(anchorDay, lastDay(y, m)))}`
}

/**
 * The next review after one is completed on `today`: the due date moved on by
 * the frequency, or, when that is not after today (overdue by a full cycle or
 * more), today moved on by the frequency, which also becomes the new anchor day.
 */
export function nextReviewAfterCompletion(due: string, today: string, months: number, anchorDay: number) {
  const next = addMonthsAnchored(due, months, anchorDay)
  if (next > today) return { next, anchorDay }
  const todayDay = parts(today)[2]
  return { next: addMonthsAnchored(today, months, todayDay), anchorDay: todayDay }
}
