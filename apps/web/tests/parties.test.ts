// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import { draftToParty, partyDraftProblem, partyToDraft, type PartyRowDraft } from '../src/lib/parties'

const row = (over: Partial<PartyRowDraft> = {}): PartyRowDraft => ({
  rowKey: 'k', partyType: 'CLIENT', entityId: '1', roleLabel: 'Customer', notes: '', ...over,
})

describe('parties drafts', () => {
  test('round-trips a stored party and sets only the matching id', () => {
    const draft = partyToDraft({ agreementPartyId: 7, partyType: 'SUPPLIER', roleLabel: 'Vendor', supplierId: 3, notes: null }, 0)
    expect(draft).toMatchObject({ partyType: 'SUPPLIER', entityId: '3', roleLabel: 'Vendor', notes: '' })
    expect(draftToParty(draft)).toEqual({ partyType: 'SUPPLIER', roleLabel: 'Vendor', clientId: null, supplierId: 3, internalTeamId: null, notes: null })
  })
  test('trims the role label and notes on save', () => {
    expect(draftToParty(row({ roleLabel: '  Customer ', notes: '  ' }))).toMatchObject({ roleLabel: 'Customer', notes: null })
  })
  test('reports missing target, blank or long role, and duplicates', () => {
    expect(partyDraftProblem([row()])).toBeNull()
    expect(partyDraftProblem([row({ entityId: '' })])).toContain('choose a client')
    expect(partyDraftProblem([row({ roleLabel: '   ' })])).toContain('enter a role')
    expect(partyDraftProblem([row({ roleLabel: 'x'.repeat(101) })])).toContain('at most 100')
    expect(partyDraftProblem([row(), row({ roleLabel: ' customer ' })])).toContain('already listed')
    expect(partyDraftProblem([row(), row({ partyType: 'TEAM' })])).toBeNull()
  })
})

describe('role length', () => {
  test('counts characters (code points), like the API', () => {
    expect(partyDraftProblem([row({ roleLabel: '😀'.repeat(100) })])).toBeNull()
    expect(partyDraftProblem([row({ roleLabel: '😀'.repeat(101) })])).toContain('at most 100')
  })
})
