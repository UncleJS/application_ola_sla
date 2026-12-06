// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
//
// The single place where dates are parsed and formatted for display.
// - Datetimes arrive as ISO 8601 UTC ("2026-11-08T14:05:09Z") and are shown in the
//   viewer's local time as "yyyy-MM-dd HH:mm:ss" (24h).
// - Date-only values arrive as "yyyy-MM-dd" and are calendar dates: they are shown as-is,
//   never converted through a time zone.
// No toLocale*, no Intl: the output never depends on the browser or OS locale.

const pad2 = (n: number) => String(n).padStart(2, '0')
const pad4 = (n: number) => String(n).padStart(4, '0')

/** ISO UTC instant -> "yyyy-MM-dd HH:mm:ss" in the viewer's local time zone. */
export function formatLocalDateTime(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return (
    `${pad4(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  )
}

const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/

/**
 * Calendar date -> "yyyy-MM-dd". Accepts "yyyy-MM-dd"; for a legacy full ISO string it
 * takes the first 10 characters with no time zone conversion, so the day never shifts.
 */
export function formatDateOnly(value?: string | null) {
  if (!value) return '—'
  const match = DATE_PREFIX.exec(value)
  return match ? match[0] : '—'
}

/** Normalise an API date-only value for a form field ("" when missing). */
export function toDateOnlyValue(value?: string | null) {
  if (!value) return ''
  const match = DATE_PREFIX.exec(value)
  return match ? match[0] : ''
}

export function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number) {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

export type DateParts = { year: number; month: number; day: number }

/**
 * Strict "yyyy-MM-dd" parser. Rejects anything that is not exactly that shape and any
 * date that does not exist on the calendar (2026-02-30, 2025-02-29, 2026-13-01).
 */
export function parseDateOnly(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) return null
  if (day > daysInMonth(year, month)) return null
  return { year, month, day }
}

export function isValidDateOnly(value: string) {
  return parseDateOnly(value) !== null
}

/** Error text for a date-only field, or "" when the value is acceptable. */
export function dateOnlyError(value: string, required = false) {
  if (!value) return required ? 'Enter a date as yyyy-MM-dd.' : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Use the format yyyy-MM-dd.'
  if (!isValidDateOnly(value)) return `${value} is not a real calendar date.`
  return ''
}

export function formatDateParts({ year, month, day }: DateParts) {
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`
}

/** "yyyy-MM" header for calendar widgets. */
export function formatYearMonth(year: number, month: number) {
  return `${pad4(year)}-${pad2(month)}`
}

/** Today's calendar date in the viewer's local time zone, as "yyyy-MM-dd". */
export function todayDateOnly(now = new Date()) {
  return formatDateParts({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() })
}

/** Shift a year/month by `delta` months. */
export function addMonths(year: number, month: number, delta: number) {
  const index = year * 12 + (month - 1) + delta
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

/** Day of week (0 = Monday … 6 = Sunday) of a calendar date, independent of time zone. */
export function weekdayIndex({ year, month, day }: DateParts) {
  // Sakamoto's algorithm: 0 = Sunday.
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
  const y = month < 3 ? year - 1 : year
  const sunday0 = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + t[month - 1] + day) % 7
  return (sunday0 + 6) % 7
}

/** Move a calendar date by `delta` days. */
export function addDays(parts: DateParts, delta: number): DateParts {
  let { year, month, day } = parts
  day += delta
  while (day < 1) {
    ;({ year, month } = addMonths(year, month, -1))
    day += daysInMonth(year, month)
  }
  while (day > daysInMonth(year, month)) {
    day -= daysInMonth(year, month)
    ;({ year, month } = addMonths(year, month, 1))
  }
  return { year, month, day }
}

export function statusTone(status?: string | null) {
  switch (status) {
    case 'ACTIVE':
    case 'APPROVED':
      return 'border-primary bg-primary/10'
    case 'UNDER_REVIEW':
      return 'border-warning bg-warning/10'
    case 'REJECTED':
    case 'RETIRED':
    case 'SUPERSEDED':
      return 'border-danger bg-danger/10'
    default:
      return 'border-border bg-background-elevated'
  }
}
