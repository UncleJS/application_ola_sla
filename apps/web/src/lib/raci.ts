// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { RaciAssignment } from './types'

export type StakeholderType = 'team' | 'client' | 'supplier'
export type RaciRoleCode = 'R' | 'A' | 'C' | 'I'

export interface RaciRowDraft {
  rowKey: string
  roleCode: RaciRoleCode
  stakeholderType: StakeholderType
  entityId: string
  notes: string
}

export function assignmentToDraft(r: RaciAssignment, idx: number): RaciRowDraft {
  let stakeholderType: StakeholderType = 'team'
  let entityId = ''
  if (r.internalTeamId) { stakeholderType = 'team'; entityId = String(r.internalTeamId) }
  else if (r.clientId) { stakeholderType = 'client'; entityId = String(r.clientId) }
  else if (r.supplierId) { stakeholderType = 'supplier'; entityId = String(r.supplierId) }
  return { rowKey: `loaded-${idx}-${r.roleCode}`, roleCode: r.roleCode as RaciRoleCode, stakeholderType, entityId, notes: r.notes ?? '' }
}

export function draftRowToAssignment(row: RaciRowDraft) {
  return {
    roleCode: row.roleCode,
    internalTeamId: row.stakeholderType === 'team' && row.entityId ? Number(row.entityId) : null,
    clientId: row.stakeholderType === 'client' && row.entityId ? Number(row.entityId) : null,
    supplierId: row.stakeholderType === 'supplier' && row.entityId ? Number(row.entityId) : null,
    notes: row.notes || null,
  }
}

export function newRaciRow(): RaciRowDraft {
  return { rowKey: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`, roleCode: 'R', stakeholderType: 'team', entityId: '', notes: '' }
}
