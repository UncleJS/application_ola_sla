// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { cleanDecimal, compareVersions, diffDocuments, diffLines, splitLines, type DiffOp, type NameLookup, type VersionLike } from './versionCompare'

/** Rebuilds both sides from an edit script, to check it is a valid diff. */
function sides(ops: DiffOp[]) {
  return {
    a: ops.filter((o) => o.op !== 'add').map((o) => o.text),
    b: ops.filter((o) => o.op !== 'remove').map((o) => o.text),
  }
}
const edits = (ops: DiffOp[]) => ops.filter((o) => o.op !== 'equal').length

describe('diffLines', () => {
  test('identical and empty inputs', () => {
    expect(diffLines([], [])).toEqual([])
    expect(diffLines(['a', 'b'], ['a', 'b'])).toEqual([{ op: 'equal', text: 'a' }, { op: 'equal', text: 'b' }])
    expect(diffLines([], ['x'])).toEqual([{ op: 'add', text: 'x' }])
    expect(diffLines(['x'], [])).toEqual([{ op: 'remove', text: 'x' }])
  })

  test('a changed line in the middle is one removal and one addition', () => {
    const ops = diffLines(['a', 'b', 'c'], ['a', 'B', 'c'])!
    expect(ops).toEqual([
      { op: 'equal', text: 'a' },
      { op: 'remove', text: 'b' },
      { op: 'add', text: 'B' },
      { op: 'equal', text: 'c' },
    ])
  })

  test('produces a minimal, valid script for the classic example', () => {
    const a = 'ABCABBA'.split('')
    const b = 'CBABAC'.split('')
    const ops = diffLines(a, b)!
    expect(sides(ops)).toEqual({ a, b })
    expect(edits(ops)).toBe(5)
  })

  test('random inputs always rebuild both sides', () => {
    let seed = 42
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (let i = 0; i < 200; i++) {
      const a = Array.from({ length: rand(30) }, () => 'abcd'[rand(4)])
      const b = Array.from({ length: rand(30) }, () => 'abcd'[rand(4)])
      const ops = diffLines(a, b)!
      expect(sides(ops)).toEqual({ a, b })
    }
  })

  test('gives up beyond the edit limit', () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`)
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`)
    expect(diffLines(a, b, { maxEdits: 10 })).toBeNull()
    expect(diffLines(a, b, { maxEdits: 100 })).not.toBeNull()
    expect(diffLines(a, b, { maxLines: 99 })).toBeNull()
    expect(diffLines(a, b, { maxWork: 50 })).toBeNull()
  })

  test('the line limit counts only what differs, so large near-identical documents still diff', () => {
    const a = Array.from({ length: 40_000 }, (_, i) => `line ${i}`)
    const b = [...a]
    b[20_000] = 'changed'
    const ops = diffLines(a, b)!
    expect(ops.filter((o) => o.op !== 'equal')).toEqual([{ op: 'remove', text: 'line 20000' }, { op: 'add', text: 'changed' }])
    expect(diffLines(a, [...a])!.every((o) => o.op === 'equal')).toBe(true)
  })

  test('repetitive input stays within the work budget', () => {
    const a = Array.from({ length: 20_000 }, (_, i) => (i % 2 ? 'x' : 'y'))
    const b = Array.from({ length: 20_000 }, (_, i) => (i % 3 ? 'x' : 'y'))
    const started = performance.now()
    const ops = diffLines(a, b)
    expect(performance.now() - started).toBeLessThan(5000)
    if (ops) expect(sides(ops)).toEqual({ a, b })
  })
})

describe('document diff', () => {
  test('splitLines normalises line ends and ignores a final newline', () => {
    expect(splitLines(null)).toEqual([])
    expect(splitLines('')).toEqual([])
    expect(splitLines('a\r\nb\rc\n')).toEqual(['a', 'b', 'c'])
  })

  test('counts additions and removals', () => {
    const diff = diffDocuments('one\ntwo\n', 'one\nthree\nfour\n')
    expect(diff).toMatchObject({ tooLarge: false, added: 2, removed: 1 })
  })

  test('flags a diff that is too large', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n')
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n')
    expect(diffDocuments(a, b)).toEqual({ tooLarge: true, added: 0, removed: 0, lines: [] })
  })
})

describe('cleanDecimal', () => {
  test('drops DECIMAL padding only from numbers', () => {
    expect(cleanDecimal('99.5000')).toBe('99.5')
    expect(cleanDecimal('100.0000')).toBe('100')
    expect(cleanDecimal('-0.2500')).toBe('-0.25')
    expect(cleanDecimal('1200')).toBe('1200')
    expect(cleanDecimal('')).toBeNull()
    expect(cleanDecimal(null)).toBeNull()
    expect(cleanDecimal('n/a')).toBe('n/a')
  })
})

describe('compareVersions', () => {
  const names: NameLookup = {
    team: (id) => ({ 1: 'Ops', 2: 'Network' } as Record<number, string>)[id] ?? null,
    client: (id) => (id === 7 ? 'Acme' : null),
    supplier: () => null,
  }
  const base: VersionLike = {
    agreementVersionId: 10,
    versionNumber: 1,
    versionTitle: 'Initial',
    statusCode: 'ACTIVE',
    documentFormatCode: 'MARKDOWN',
    effectiveFrom: '2026-01-01',
    reviewDueDate: null,
    ownerTeamId: 1,
    summaryOfChanges: '',
    documentBody: 'Intro\nTerms\n',
    services: [{ serviceId: 1, serviceName: 'Email' }, { serviceId: 2, serviceName: 'VPN' }],
    raciAssignments: [
      { roleCode: 'A', roleName: 'Accountable', internalTeamId: 1 },
      { roleCode: 'R', roleName: 'Responsible', internalTeamId: 2, notes: 'old' },
    ],
    parties: [{ partyType: 'CLIENT', roleLabel: 'Customer', clientId: 7 }],
    measures: [
      { measureName: 'Uptime', targetValue: '99.5000', unitName: 'Percent', unitSymbol: '%', raciAssignments: [{ roleCode: 'A', internalTeamId: 1 }] },
      { measureName: 'MTTR', targetValue: '4.0000' },
      { measureName: 'Old KPI' },
    ],
  }

  test('the same version has no changes', () => {
    const result = compareVersions(base, structuredClone(base), names)
    expect(result.fields).toEqual([])
    expect(result.services).toEqual({ added: [], removed: [] })
    expect(result.raci).toEqual({ added: [], removed: [], changed: [] })
    expect(result.parties).toEqual({ added: [], removed: [], changed: [] })
    expect(result.measures).toEqual({ added: [], removed: [], changed: [], unchanged: 3 })
    expect(result.document).toMatchObject({ added: 0, removed: 0 })
  })

  test('reports every kind of change', () => {
    const next: VersionLike = {
      ...structuredClone(base),
      agreementVersionId: 11,
      versionNumber: 2,
      versionTitle: 'Second',
      statusCode: 'DRAFT',
      ownerTeamId: 2,
      summaryOfChanges: null,
      documentBody: 'Intro\nNew terms\n',
      services: [{ serviceId: 2, serviceName: 'VPN' }, { serviceId: 3, serviceName: 'Backup' }],
      raciAssignments: [
        { roleCode: 'A', roleName: 'Accountable', internalTeamId: 1 },
        { roleCode: 'R', roleName: 'Responsible', internalTeamId: 2, notes: 'new' },
        { roleCode: 'I', roleName: 'Informed', clientId: 7 },
      ],
      parties: [{ partyType: 'CLIENT', roleLabel: 'Customer', clientId: 7, notes: 'signs' }, { partyType: 'SUPPLIER', roleLabel: 'Vendor', supplierId: 9 }],
      measures: [
        { measureName: 'uptime ', targetValue: '99.9', unitName: 'Percent', unitSymbol: '%', raciAssignments: [{ roleCode: 'A', internalTeamId: 2 }] },
        { measureName: 'MTTR', targetValue: '4' },
        { measureName: 'Tickets closed' },
      ],
    }
    const result = compareVersions(base, next, names)
    expect(result.fields.map((f) => f.field)).toEqual(['versionTitle', 'statusCode', 'ownerTeam'])
    expect(result.fields.find((f) => f.field === 'ownerTeam')).toMatchObject({ from: 'Ops', to: 'Network' })
    expect(result.services).toEqual({ added: ['Backup'], removed: ['Email'] })
    expect(result.raci.added).toEqual([{ role: 'Informed', target: 'Client: Acme', notes: null }])
    expect(result.raci.changed).toEqual([
      { from: { role: 'Responsible', target: 'Team: Network', notes: 'old' }, to: { role: 'Responsible', target: 'Team: Network', notes: 'new' } },
    ])
    expect(result.parties.added).toEqual([{ partyType: 'SUPPLIER', party: 'Supplier: supplier#9', roleLabel: 'Vendor', notes: null }])
    expect(result.parties.changed).toHaveLength(1)
    expect(result.measures.added).toEqual(['Tickets closed'])
    expect(result.measures.removed).toEqual(['Old KPI'])
    expect(result.measures.unchanged).toBe(1)
    const uptime = result.measures.changed[0]
    expect(uptime.fields).toEqual([
      { field: 'measureName', label: 'Name', from: 'Uptime', to: 'uptime ' },
      { field: 'targetValue', label: 'Target', from: '99.5', to: '99.9' },
    ])
    expect(uptime.raci.added).toHaveLength(1)
    expect(uptime.raci.removed).toHaveLength(1)
    expect(result.document).toMatchObject({ added: 1, removed: 1 })
  })
})
