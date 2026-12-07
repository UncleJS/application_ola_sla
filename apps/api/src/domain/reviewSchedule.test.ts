// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { addMonthsAnchored, daysBetween, nextReviewAfterCompletion, reviewDateProblem, reviewFrequencyProblem } from './reviewSchedule'

describe('reviewFrequencyProblem', () => {
  test('accepts whole months from 1 to 120', () => {
    for (const months of [1, 6, 12, 120]) expect(reviewFrequencyProblem(months)).toBeNull()
  })
  test('rejects zero, negatives, fractions, too large and non-numbers', () => {
    for (const months of [0, -1, 1.5, 121, Number.NaN, '12', null]) expect(reviewFrequencyProblem(months)).not.toBeNull()
  })
})

describe('reviewDateProblem', () => {
  test('accepts real dates inside the window', () => {
    for (const value of ['2000-01-01', '2026-12-07', '2028-02-29', '2999-12-31']) expect(reviewDateProblem(value)).toBeNull()
  })
  test('rejects bad shapes, impossible dates and dates outside the window', () => {
    for (const value of ['2026-2-1', '2026-02-30', '2027-02-29', '1999-12-31', '3000-01-01', '', null, '2026-12-07T00:00:00Z']) {
      expect(reviewDateProblem(value)).not.toBeNull()
    }
  })
})

describe('review date arithmetic', () => {
  test('daysBetween counts calendar days', () => {
    expect(daysBetween('2026-12-07', '2027-03-07')).toBe(90)
    expect(daysBetween('2026-12-07', '2026-12-01')).toBe(-6)
  })

  test('addMonthsAnchored clamps to the month end without drifting', () => {
    let date = '2027-01-31'
    const seen: string[] = []
    for (let i = 0; i < 4; i++) {
      date = addMonthsAnchored(date, 1, 31)
      seen.push(date)
    }
    expect(seen).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'])
    expect(addMonthsAnchored('2028-02-29', 12, 29)).toBe('2029-02-28')
    expect(addMonthsAnchored('2029-02-28', 12, 29)).toBe('2030-02-28')
    expect(addMonthsAnchored('2031-02-28', 12, 29)).toBe('2032-02-29')
    expect(addMonthsAnchored('2026-11-15', 2, 15)).toBe('2027-01-15')
  })

  test('nextReviewAfterCompletion moves on from the due date, or from today when overdue by a cycle', () => {
    expect(nextReviewAfterCompletion('2026-12-01', '2026-12-07', 12, 1)).toEqual({ next: '2027-12-01', anchorDay: 1 })
    expect(nextReviewAfterCompletion('2027-01-31', '2026-12-07', 1, 31)).toEqual({ next: '2027-02-28', anchorDay: 31 })
    expect(nextReviewAfterCompletion('2025-01-15', '2026-12-07', 12, 15)).toEqual({ next: '2027-12-07', anchorDay: 7 })
    // Exactly one cycle overdue: due + frequency is today, so it moves on from today.
    expect(nextReviewAfterCompletion('2025-12-07', '2026-12-07', 12, 7)).toEqual({ next: '2027-12-07', anchorDay: 7 })
  })
})
