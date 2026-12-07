// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { StakeholderType } from './raci'
import type { AgreementParty } from './types'

export type PartyType = 'CLIENT' | 'SUPPLIER' | 'TEAM'

export const PARTY_TYPE_LABELS: Record<PartyType, string> = { CLIENT: 'Client', SUPPLIER: 'Supplier', TEAM: 'Team' }

/** The master-data list a party type picks from. */
export const PARTY_STAKEHOLDER: Record<PartyType, StakeholderType> = { CLIENT: 'client', SUPPLIER: 'supplier', TEAM: 'team' }

export const ROLE_LABEL_MAX = 100

export interface PartyRowDraft {
  rowKey: string
  partyType: PartyType
  entityId: string
  roleLabel: string
  notes: string
}

export function partyToDraft(p: AgreementParty, idx: number): PartyRowDraft {
  const partyType = (p.partyType in PARTY_TYPE_LABELS ? p.partyType : 'CLIENT') as PartyType
  const id = partyType === 'CLIENT' ? p.clientId : partyType === 'SUPPLIER' ? p.supplierId : p.internalTeamId
  return {
    rowKey: `loaded-${p.agreementPartyId ?? idx}`,
    partyType,
    entityId: id ? String(id) : '',
    roleLabel: p.roleLabel ?? '',
    notes: p.notes ?? '',
  }
}

export function draftToParty(row: PartyRowDraft) {
  const id = row.entityId ? Number(row.entityId) : null
  return {
    partyType: row.partyType,
    roleLabel: row.roleLabel.trim(),
    clientId: row.partyType === 'CLIENT' ? id : null,
    supplierId: row.partyType === 'SUPPLIER' ? id : null,
    internalTeamId: row.partyType === 'TEAM' ? id : null,
    notes: row.notes.trim() || null,
  }
}

export function newPartyRow(): PartyRowDraft {
  return { rowKey: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`, partyType: 'CLIENT', entityId: '', roleLabel: '', notes: '' }
}

/** First problem in the draft list (mirrors the API checks), or null. */
export function partyDraftProblem(rows: readonly PartyRowDraft[]): string | null {
  const seen = new Set<string>()
  for (const [i, row] of rows.entries()) {
    const n = i + 1
    if (!row.entityId) return `Party ${n}: choose a ${PARTY_TYPE_LABELS[row.partyType].toLowerCase()}.`
    const label = row.roleLabel.trim()
    if (!label) return `Party ${n}: enter a role (for example Customer or Service provider).`
    // Characters as the API counts them (code points), not UTF-16 units.
    if ([...label].length > ROLE_LABEL_MAX) return `Party ${n}: the role may be at most ${ROLE_LABEL_MAX} characters.`
    const key = `${row.partyType}:${row.entityId}|${label.toLowerCase()}`
    if (seen.has(key)) return `Party ${n}: the same party is already listed with this role.`
    seen.add(key)
  }
  return null
}
