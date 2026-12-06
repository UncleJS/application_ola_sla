// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
//
// Run with a non-UTC zone and the en-US locale, e.g.
//   TZ=America/New_York LANG=en_US.UTF-8 bun test
// so any accidental locale or time-zone dependence shows up.
import { describe, expect, test } from 'bun:test'
import {
  addDays,
  dateOnlyError,
  formatDateOnly,
  formatLocalDateTime,
  formatYearMonth,
  isValidDateOnly,
  parseDateOnly,
  weekdayIndex,
} from '../src/lib/format'

const AM_PM = /\b(AM|PM)\b/i
const US_DATE = /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/
const DATETIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

describe('environment', () => {
  test('runs in a non-UTC zone', () => {
    // 2026-11-08 is after the US DST change: New York is UTC-5.
    expect(new Date('2026-11-08T14:05:09Z').getTimezoneOffset()).not.toBe(0)
  })
})

describe('formatLocalDateTime', () => {
  test('converts UTC to local time as yyyy-MM-dd HH:mm:ss (24h)', () => {
    const out = formatLocalDateTime('2026-11-08T14:05:09Z')
    expect(out).toMatch(DATETIME)
    if (process.env.TZ === 'America/New_York') expect(out).toBe('2026-11-08 09:05:09')
  })

  test('uses a 24-hour clock in the afternoon', () => {
    const out = formatLocalDateTime('2026-07-01T22:30:00Z')
    expect(out).toMatch(DATETIME)
    if (process.env.TZ === 'America/New_York') expect(out).toBe('2026-07-01 18:30:00')
  })

  test('never shows AM/PM or M/d/yyyy', () => {
    for (const value of ['2026-01-01T00:00:00Z', '2026-06-15T12:00:00Z', '2026-12-31T23:59:59Z']) {
      const out = formatLocalDateTime(value)
      expect(out).not.toMatch(AM_PM)
      expect(out).not.toMatch(US_DATE)
      expect(out).toMatch(DATETIME)
    }
  })

  test('returns a dash for empty or invalid input', () => {
    expect(formatLocalDateTime(null)).toBe('—')
    expect(formatLocalDateTime(undefined)).toBe('—')
    expect(formatLocalDateTime('not a date')).toBe('—')
  })
})

describe('formatDateOnly', () => {
  test('keeps the calendar date, with no time-zone shift', () => {
    expect(formatDateOnly('2026-03-01')).toBe('2026-03-01')
    expect(formatDateOnly('2026-01-01')).toBe('2026-01-01')
    expect(formatDateOnly('2026-12-31')).toBe('2026-12-31')
  })

  test('takes the date part of a legacy ISO string without converting it', () => {
    // Midnight UTC is the previous evening in New York; the date must not move back a day.
    expect(formatDateOnly('2026-03-01T00:00:00.000Z')).toBe('2026-03-01')
  })

  test('never shows AM/PM or M/d/yyyy', () => {
    const out = formatDateOnly('2026-11-08')
    expect(out).not.toMatch(AM_PM)
    expect(out).not.toMatch(US_DATE)
  })

  test('returns a dash for empty or invalid input', () => {
    expect(formatDateOnly(null)).toBe('—')
    expect(formatDateOnly('')).toBe('—')
    expect(formatDateOnly('11/08/2026')).toBe('—')
  })
})

describe('date-only validator', () => {
  test('accepts real dates, including leap days', () => {
    expect(isValidDateOnly('2026-03-01')).toBe(true)
    expect(isValidDateOnly('2024-02-29')).toBe(true)
    expect(isValidDateOnly('2000-02-29')).toBe(true)
    expect(parseDateOnly('2026-11-08')).toEqual({ year: 2026, month: 11, day: 8 })
  })

  test('rejects impossible dates', () => {
    expect(isValidDateOnly('2026-02-30')).toBe(false)
    expect(isValidDateOnly('2025-02-29')).toBe(false)
    expect(isValidDateOnly('1900-02-29')).toBe(false)
    expect(isValidDateOnly('2026-04-31')).toBe(false)
    expect(isValidDateOnly('2026-13-01')).toBe(false)
    expect(isValidDateOnly('2026-00-10')).toBe(false)
    expect(isValidDateOnly('2026-01-00')).toBe(false)
  })

  test('rejects other formats', () => {
    for (const value of ['11/08/2026', '2026-1-8', '2026/11/08', '2026-11-08T00:00:00Z', ' 2026-11-08', '20261108']) {
      expect(isValidDateOnly(value)).toBe(false)
    }
  })

  test('dateOnlyError explains the problem', () => {
    expect(dateOnlyError('')).toBe('')
    expect(dateOnlyError('', true)).toContain('yyyy-MM-dd')
    expect(dateOnlyError('11/08/2026')).toBe('Use the format yyyy-MM-dd.')
    expect(dateOnlyError('2026-02-30')).toContain('not a real calendar date')
    expect(dateOnlyError('2024-02-29')).toBe('')
  })
})

describe('calendar helpers', () => {
  test('yyyy-MM header', () => {
    expect(formatYearMonth(2026, 3)).toBe('2026-03')
  })

  test('weekday is independent of the time zone (0 = Monday)', () => {
    expect(weekdayIndex({ year: 2026, month: 11, day: 8 })).toBe(6) // Sunday
    expect(weekdayIndex({ year: 2026, month: 3, day: 2 })).toBe(0) // Monday
  })

  test('addDays crosses month and year ends', () => {
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({ year: 2027, month: 1, day: 1 })
    expect(addDays({ year: 2024, month: 3, day: 1 }, -1)).toEqual({ year: 2024, month: 2, day: 29 })
  })
})
