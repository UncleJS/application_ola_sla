// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { HttpError } from '../lib/errors'
import { targetKey, validatePartyLinks, validateRaciAssignments } from './raci'

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn()
  } catch (error) {
    return error instanceof HttpError ? error.statusCode : -1
  }
  return undefined
}

describe('targetKey', () => {
  test('names the single target, or null for none or several', () => {
    expect(targetKey({ internalTeamId: 3 })).toBe('TEAM:3')
    expect(targetKey({ clientId: 4, supplierId: null })).toBe('CLIENT:4')
    expect(targetKey({})).toBeNull()
    expect(targetKey({ internalTeamId: 1, clientId: 1 })).toBeNull()
  })
})

describe('validateRaciAssignments', () => {
  test('accepts one Accountable and distinct role/target pairs', () => {
    expect(statusOf(() => validateRaciAssignments([
      { roleCode: 'A', internalTeamId: 1 },
      { roleCode: 'R', internalTeamId: 1 },
      { roleCode: 'C', clientId: 1 },
      { roleCode: 'C', supplierId: 1 },
    ]))).toBeUndefined()
  })
  test('rejects no or two Accountables', () => {
    expect(statusOf(() => validateRaciAssignments([{ roleCode: 'R', internalTeamId: 1 }]))).toBe(422)
    expect(statusOf(() => validateRaciAssignments([{ roleCode: 'A', internalTeamId: 1 }, { roleCode: 'A', internalTeamId: 2 }]))).toBe(422)
  })
  test('rejects entries with no target or more than one target', () => {
    expect(statusOf(() => validateRaciAssignments([{ roleCode: 'A' }]))).toBe(422)
    expect(statusOf(() => validateRaciAssignments([{ roleCode: 'A', internalTeamId: 1, clientId: 2 }]))).toBe(422)
  })
  test('rejects the same role given twice to the same target', () => {
    expect(statusOf(() => validateRaciAssignments([
      { roleCode: 'A', internalTeamId: 1 },
      { roleCode: 'I', clientId: 7 },
      { roleCode: 'I', clientId: 7, notes: 'again' },
    ]))).toBe(422)
  })
})

describe('validatePartyLinks', () => {
  test('accepts parties whose target matches their type', () => {
    expect(statusOf(() => validatePartyLinks([
      { partyType: 'CLIENT', roleLabel: 'Customer', clientId: 1 },
      { partyType: 'SUPPLIER', roleLabel: 'Vendor', supplierId: 2 },
      { partyType: 'TEAM', roleLabel: 'Provider', internalTeamId: 3 },
      { partyType: 'TEAM', roleLabel: 'Escalation', internalTeamId: 3 },
    ]))).toBeUndefined()
    expect(statusOf(() => validatePartyLinks([]))).toBeUndefined()
  })
  test('rejects a target that does not match partyType', () => {
    expect(statusOf(() => validatePartyLinks([{ partyType: 'CLIENT', roleLabel: 'x', supplierId: 1 }]))).toBe(422)
    expect(statusOf(() => validatePartyLinks([{ partyType: 'TEAM', roleLabel: 'x', clientId: 1 }]))).toBe(422)
  })
  test('rejects no target or several targets', () => {
    expect(statusOf(() => validatePartyLinks([{ partyType: 'CLIENT', roleLabel: 'x' }]))).toBe(422)
    expect(statusOf(() => validatePartyLinks([{ partyType: 'CLIENT', roleLabel: 'x', clientId: 1, supplierId: 2 }]))).toBe(422)
  })
  test('rejects the same party twice with the same role label', () => {
    expect(statusOf(() => validatePartyLinks([
      { partyType: 'CLIENT', roleLabel: 'Customer', clientId: 1 },
      { partyType: 'CLIENT', roleLabel: ' customer ', clientId: 1 },
    ]))).toBe(422)
  })
})
