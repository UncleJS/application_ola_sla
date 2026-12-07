// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import { defaultCompareIds, describeItemChange, foldDiff, numberLines } from '../src/lib/compare'
import type { DiffLine } from '../src/lib/types'

const eq = (text: string): DiffLine => ({ op: 'equal', text })

describe('numberLines', () => {
  test('numbers each side separately', () => {
    const lines = numberLines([eq('a'), { op: 'remove', text: 'b' }, { op: 'add', text: 'B' }, eq('c')])
    expect(lines.map((l) => [l.fromLine, l.toLine])).toEqual([[1, 1], [2, null], [null, 2], [3, 3]])
  })
})

describe('foldDiff', () => {
  const long = Array.from({ length: 20 }, (_, i) => eq(`l${i + 1}`))

  test('folds unchanged runs away from changes, keeping context', () => {
    const lines = [...long.slice(0, 10), { op: 'add' as const, text: 'new' }, ...long.slice(10)]
    const segments = foldDiff(lines, 3)
    expect(segments.map((s) => [s.kind, s.lines.length])).toEqual([['skip', 7], ['lines', 7], ['skip', 7]])
    const shown = segments[1].lines
    expect(shown[0].text).toBe('l8')
    expect(shown[3]).toMatchObject({ op: 'add', text: 'new', fromLine: null, toLine: 11 })
  })

  test('an unchanged document is one fold, and short runs are not folded', () => {
    expect(foldDiff(long).map((s) => s.kind)).toEqual(['skip'])
    expect(foldDiff([eq('a'), eq('b')]).map((s) => s.kind)).toEqual(['lines'])
    expect(foldDiff([])).toEqual([])
  })

  test('changes close together share one shown segment', () => {
    const lines = [eq('a'), { op: 'remove' as const, text: 'b' }, eq('c'), eq('d'), { op: 'add' as const, text: 'e' }]
    expect(foldDiff(lines, 1).map((s) => s.kind)).toEqual(['lines'])
  })
})

describe('defaultCompareIds', () => {
  const versions = [
    { agreementVersionId: 30, versionNumber: 3, isCurrent: 0 },
    { agreementVersionId: 10, versionNumber: 1, isCurrent: 0 },
    { agreementVersionId: 20, versionNumber: 2, isCurrent: 1 },
  ]

  test('defaults to the current version against the one before it', () => {
    expect(defaultCompareIds(versions)).toEqual({ from: 10, to: 20 })
  })

  test('a requested version is compared with the one before it; v1 with v2, older first', () => {
    expect(defaultCompareIds(versions, 30)).toEqual({ from: 20, to: 30 })
    expect(defaultCompareIds(versions, 10)).toEqual({ from: 10, to: 20 })
    expect(defaultCompareIds(versions, 30, 10)).toEqual({ from: 10, to: 30 })
    expect(defaultCompareIds(versions, 10, 30)).toEqual({ from: 30, to: 10 })
  })

  test('null for unknown versions, the same version twice, or fewer than two versions', () => {
    expect(defaultCompareIds(versions, 99)).toBeNull()
    expect(defaultCompareIds(versions, 30, 99)).toBeNull()
    expect(defaultCompareIds(versions, 30, 30)).toBeNull()
    expect(defaultCompareIds([versions[0]])).toBeNull()
  })
})

describe('describeItemChange', () => {
  test('lists only the fields that differ', () => {
    const from = { roleLabel: 'customer', notes: null as string | null }
    const to = { roleLabel: 'Customer', notes: null as string | null }
    expect(describeItemChange(from, to, [['roleLabel', 'role'], ['notes', 'notes']])).toEqual(['role "customer" → "Customer"'])
    expect(describeItemChange(from, { ...from, notes: 'x' }, [['notes', 'notes']])).toEqual(['notes (none) → "x"'])
    expect(describeItemChange(from, from, [['roleLabel', 'role']])).toEqual([])
  })
})
