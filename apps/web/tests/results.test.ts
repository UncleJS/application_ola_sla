// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import { directionChoice, directionPayload, formatPct, isRecordableVersion, sparkline, trimDecimal, withUnit } from '../src/lib/results'

describe('decimal and percentage formatting', () => {
  test('trims trailing fraction zeros only', () => {
    expect(trimDecimal('99.5000')).toBe('99.5')
    expect(trimDecimal('4.0000')).toBe('4')
    expect(trimDecimal('100')).toBe('100')
    expect(trimDecimal('-0.0100')).toBe('-0.01')
    expect(trimDecimal(null)).toBe('')
  })

  test('adds the unit symbol, or a dash when empty', () => {
    expect(withUnit('99.9000', '%')).toBe('99.9 %')
    expect(withUnit('4', null)).toBe('4')
    expect(withUnit(null, '%')).toBe('—')
  })

  test('formats percentages without locale formatting', () => {
    expect(formatPct(97.5)).toBe('97.5%')
    expect(formatPct(100)).toBe('100%')
    expect(formatPct(66.66)).toBe('66.7%')
    expect(formatPct(null)).toBe('—')
  })
})

describe('direction select', () => {
  test('round-trips between the API value and the select', () => {
    expect(directionChoice(null)).toBe('')
    expect(directionChoice(undefined)).toBe('')
    expect(directionChoice(1)).toBe('1')
    expect(directionChoice(true)).toBe('1')
    expect(directionChoice(0)).toBe('0')
    expect(directionChoice(false)).toBe('0')
    expect(directionPayload('')).toBeNull()
    expect(directionPayload('1')).toBe(true)
    expect(directionPayload('0')).toBe(false)
  })
})

describe('sparkline', () => {
  test('scales into the box with higher values drawn higher', () => {
    const line = sparkline([0, 10], 100, 20, null, 0)
    expect(line.points).toEqual([{ x: 0, y: 20 }, { x: 100, y: 0 }])
    expect(line.path).toBe('M0 20 L100 0')
    expect(line.referenceY).toBeNull()
  })

  test('includes the reference line in the scale', () => {
    const line = sparkline([5, 5], 100, 20, 10, 0)
    expect(line.referenceY).toBe(0)
    expect(line.points.every((p) => p?.y === 20)).toBe(true)
  })

  test('breaks the path at gaps and centres a flat or single value', () => {
    const gappy = sparkline([1, null, 2, 3], 30, 10, null, 0)
    expect(gappy.points[1]).toBeNull()
    expect(gappy.path.match(/M/g)).toHaveLength(2)
    expect(sparkline([7], 40, 10, null, 0).points).toEqual([{ x: 20, y: 5 }])
    expect(sparkline([], 40, 10).path).toBe('')
  })
})

describe('isRecordableVersion', () => {
  test('approved, active and superseded versions accept results', () => {
    for (const statusCode of ['APPROVED', 'ACTIVE', 'SUPERSEDED']) {
      expect(isRecordableVersion({ statusCode, approvalDate: '2026-01-02T03:04:05Z' })).toBe(true)
    }
  })

  test('a retired version accepts results only if it was approved', () => {
    expect(isRecordableVersion({ statusCode: 'RETIRED', approvalDate: '2026-01-02T03:04:05Z' })).toBe(true)
    expect(isRecordableVersion({ statusCode: 'RETIRED', approvalDate: null })).toBe(false)
    expect(isRecordableVersion({ statusCode: 'RETIRED' })).toBe(false)
  })

  test('draft, in-review and rejected versions never accept results', () => {
    for (const statusCode of ['DRAFT', 'UNDER_REVIEW', 'REJECTED']) {
      expect(isRecordableVersion({ statusCode, approvalDate: '2026-01-02T03:04:05Z' })).toBe(false)
    }
  })
})
