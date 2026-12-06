// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { PoolConnection } from 'mysql2/promise'
import type { Lookups } from '../db/lookups'
import { HttpError } from '../lib/errors'

// ── RACI / parties / services ────────────────────────────────────────────────

export type RaciAssignmentInput = {
  roleCode: string
  internalTeamId?: number | null
  clientId?: number | null
  supplierId?: number | null
  notes?: string | null
}

export type PartyLinkInput = {
  partyType?: string | null
  roleLabel?: string | null
  clientId?: number | null
  internalTeamId?: number | null
  supplierId?: number | null
  notes?: string | null
}

export function requireExactlyOneAccountable(assignments: RaciAssignmentInput[]) {
  const accountableCount = assignments.filter((entry) => entry.roleCode === 'A').length
  if (accountableCount !== 1) {
    throw new HttpError(422, 'Exactly one Accountable assignment is required.')
  }
}

type Targeted = { internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null }

/** The one target of an entry as `kind:id`, or null when it has none or several. */
export function targetKey(entry: Targeted): string | null {
  const targets = [
    entry.internalTeamId != null ? `TEAM:${entry.internalTeamId}` : null,
    entry.clientId != null ? `CLIENT:${entry.clientId}` : null,
    entry.supplierId != null ? `SUPPLIER:${entry.supplierId}` : null,
  ].filter((target): target is string => target !== null)
  return targets.length === 1 ? targets[0] : null
}

export function ensureAssignableTarget(entry: RaciAssignmentInput) {
  if (targetKey(entry) === null) {
    throw new HttpError(422, 'Each RACI assignment must target exactly one team, client, or supplier.')
  }
}

/**
 * Validate a RACI list: exactly one Accountable, exactly one target per entry,
 * and no role given twice to the same target.
 */
export function validateRaciAssignments(assignments: readonly RaciAssignmentInput[]) {
  requireExactlyOneAccountable([...assignments])
  const seen = new Set<string>()
  for (const entry of assignments) {
    ensureAssignableTarget(entry)
    const key = `${entry.roleCode}|${targetKey(entry)}`
    if (seen.has(key)) {
      throw new HttpError(422, `Duplicate RACI assignment: role ${entry.roleCode} is given to the same target more than once.`)
    }
    seen.add(key)
  }
}

/** Which id field a party type must use. */
const PARTY_TARGET_FIELD = { CLIENT: 'clientId', SUPPLIER: 'supplierId', TEAM: 'internalTeamId' } as const

/**
 * Validate agreement parties: exactly one target per party, the target must
 * match partyType (CLIENT -> clientId, SUPPLIER -> supplierId, TEAM ->
 * internalTeamId), and the same party may not appear twice with one role label.
 */
export function validatePartyLinks(partyLinks: readonly PartyLinkInput[]) {
  const seen = new Set<string>()
  for (const party of partyLinks) {
    const target = targetKey(party)
    if (target === null) {
      throw new HttpError(422, 'Each agreement party must reference exactly one client, supplier, or team.')
    }
    const field = PARTY_TARGET_FIELD[String(party.partyType) as keyof typeof PARTY_TARGET_FIELD]
    if (!field || party[field] == null) {
      throw new HttpError(422, `An agreement party of type ${party.partyType} must reference its ${field ?? 'matching'} target.`)
    }
    const key = `${(party.roleLabel ?? '').trim().toLowerCase()}|${target}`
    if (seen.has(key)) {
      throw new HttpError(422, 'Duplicate agreement party: the same party is listed twice with the same role label.')
    }
    seen.add(key)
  }
}

/**
 * The replace* helpers below delete the old rows, then insert the new ones.
 * For a version created in the same transaction pass isNew: there is nothing
 * to delete, and skipping the DELETE avoids gap locks that made concurrent
 * POST /agreements deadlock.
 */
export type ReplaceOptions = { isNew?: boolean }

export async function replaceVersionServices(
  conn: PoolConnection,
  agreementVersionId: number,
  serviceIds: number[],
  { isNew = false }: ReplaceOptions = {},
) {
  if (!isNew) await conn.execute('DELETE FROM agreement_service WHERE agreement_version_id = ?', [agreementVersionId])
  for (const serviceId of new Set(serviceIds)) {
    await conn.execute('INSERT INTO agreement_service (agreement_version_id, service_id) VALUES (?, ?)', [agreementVersionId, serviceId])
  }
}

export async function replaceVersionParties(
  conn: PoolConnection,
  agreementVersionId: number,
  partyLinks: PartyLinkInput[],
  { isNew = false }: ReplaceOptions = {},
) {
  validatePartyLinks(partyLinks)
  if (!isNew) await conn.execute('DELETE FROM agreement_party WHERE agreement_version_id = ?', [agreementVersionId])
  for (const party of partyLinks) {
    await conn.execute(
      `INSERT INTO agreement_party
        (agreement_version_id, party_type, role_label, client_id, internal_team_id, supplier_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        agreementVersionId,
        party.partyType ?? null,
        party.roleLabel ?? null,
        party.clientId ?? null,
        party.internalTeamId ?? null,
        party.supplierId ?? null,
        party.notes ?? null,
      ],
    )
  }
}

export async function replaceVersionRaci(
  conn: PoolConnection,
  agreementVersionId: number,
  assignments: RaciAssignmentInput[],
  lookups: Lookups,
  { isNew = false }: ReplaceOptions = {},
) {
  validateRaciAssignments(assignments)
  if (!isNew) await conn.execute('DELETE FROM agreement_raci WHERE agreement_version_id = ?', [agreementVersionId])
  for (const assignment of assignments) {
    await conn.execute(
      `INSERT INTO agreement_raci
        (agreement_version_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        agreementVersionId,
        lookups.raciRoles[String(assignment.roleCode)],
        assignment.internalTeamId ?? null,
        assignment.clientId ?? null,
        assignment.supplierId ?? null,
        assignment.notes ?? null,
      ],
    )
  }
}

export async function replaceMeasureRaci(conn: PoolConnection, measureId: number, assignments: RaciAssignmentInput[], lookups: Lookups) {
  validateRaciAssignments(assignments)
  await conn.execute('DELETE FROM agreement_measure_raci WHERE agreement_measure_id = ?', [measureId])
  for (const assignment of assignments) {
    await conn.execute(
      `INSERT INTO agreement_measure_raci
        (agreement_measure_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        measureId,
        lookups.raciRoles[String(assignment.roleCode)],
        assignment.internalTeamId ?? null,
        assignment.clientId ?? null,
        assignment.supplierId ?? null,
        assignment.notes ?? null,
      ],
    )
  }
}
