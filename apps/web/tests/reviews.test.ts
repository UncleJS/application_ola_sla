// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import {
  bucketDueReviews,
  daysBetween,
  describeDaysUntil,
  describeFrequency,
  reviewBucket,
  reviewScheduleProblem,
  utcToday,
} from '../src/lib/reviews'

describe('review buckets', () => {
  test('puts negative days in overdue, 0-30 in due30, 31-90 in due90, the rest nowhere', () => {
    expect(reviewBucket(-1)).toBe('overdue')
    expect(reviewBucket(0)).toBe('due30')
    expect(reviewBucket(30)).toBe('due30')
    expect(reviewBucket(31)).toBe('due90')
    expect(reviewBucket(90)).toBe('due90')
    expect(reviewBucket(91)).toBeNull()
    expect(reviewBucket(null)).toBeNull()
    expect(reviewBucket('abc')).toBeNull()
  })

  test('accepts days as strings (BIGINT columns) and keeps row order', () => {
    const rows = [
      { id: 1, days_until_review: '-5' },
      { id: 2, days_until_review: 10 },
      { id: 3, days_until_review: '-1' },
      { id: 4, days_until_review: 60 },
      { id: 5, days_until_review: 400 },
    ]
    const buckets = bucketDueReviews(rows)
    expect(buckets.overdue.map((r) => r.id)).toEqual([1, 3])
    expect(buckets.due30.map((r) => r.id)).toEqual([2])
    expect(buckets.due90.map((r) => r.id)).toEqual([4])
  })
})

describe('review dates', () => {
  test('utcToday uses the UTC calendar date', () => {
    expect(utcToday(new Date('2026-12-31T23:30:00Z'))).toBe('2026-12-31')
    expect(utcToday(new Date('2027-01-01T00:30:00+02:00'))).toBe('2026-12-31')
  })

  test('daysBetween counts calendar days across months and leap days', () => {
    expect(daysBetween('2026-12-07', '2026-12-07')).toBe(0)
    expect(daysBetween('2026-12-07', '2027-01-06')).toBe(30)
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2)
    expect(daysBetween('2026-12-07', '2026-12-01')).toBe(-6)
    expect(daysBetween('2026-02-30', '2026-03-01')).toBeNull()
  })

  test('describes days and frequencies', () => {
    expect(describeDaysUntil(-1)).toBe('Overdue by 1 day')
    expect(describeDaysUntil('-3')).toBe('Overdue by 3 days')
    expect(describeDaysUntil(0)).toBe('Due today')
    expect(describeDaysUntil(12)).toBe('Due in 12 days')
    expect(describeFrequency(1)).toBe('Every month')
    expect(describeFrequency(6)).toBe('Every 6 months')
    expect(describeFrequency(12)).toBe('Every year')
    expect(describeFrequency(24)).toBe('Every 2 years')
    expect(describeFrequency(18)).toBe('Every 18 months')
  })
})

describe('reviewScheduleProblem', () => {
  const form = (over = {}) => ({ frequency: '12', nextReviewDate: '2027-06-30', ownerTeamId: '', ...over })

  test('accepts a valid form', () => {
    expect(reviewScheduleProblem(form())).toBeNull()
    expect(reviewScheduleProblem(form({ frequency: ' 120 ' }))).toBeNull()
  })

  test('rejects bad frequencies and dates', () => {
    for (const frequency of ['', '0', '121', '1.5', '-1', 'abc']) expect(reviewScheduleProblem(form({ frequency }))).not.toBeNull()
    for (const nextReviewDate of ['', '2027-6-30', '2027-02-29', '1999-12-31', '3000-01-01', '06/30/2027']) {
      expect(reviewScheduleProblem(form({ nextReviewDate }))).not.toBeNull()
    }
  })
})
