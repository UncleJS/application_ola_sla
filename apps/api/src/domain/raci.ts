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

export function ensureAssignableTarget(entry: RaciAssignmentInput) {
  const hasTarget = entry.internalTeamId != null || entry.clientId != null || entry.supplierId != null
  if (!hasTarget) {
    throw new HttpError(422, 'Each RACI assignment must target a team, client, or supplier.')
  }
}

export async function replaceVersionServices(conn: PoolConnection, agreementVersionId: number, serviceIds: number[]) {
  await conn.execute('DELETE FROM agreement_service WHERE agreement_version_id = ?', [agreementVersionId])
  for (const serviceId of new Set(serviceIds)) {
    await conn.execute('INSERT INTO agreement_service (agreement_version_id, service_id) VALUES (?, ?)', [agreementVersionId, serviceId])
  }
}

export async function replaceVersionParties(conn: PoolConnection, agreementVersionId: number, partyLinks: PartyLinkInput[]) {
  await conn.execute('DELETE FROM agreement_party WHERE agreement_version_id = ?', [agreementVersionId])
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

export async function replaceVersionRaci(conn: PoolConnection, agreementVersionId: number, assignments: RaciAssignmentInput[], lookups: Lookups) {
  requireExactlyOneAccountable(assignments)
  assignments.forEach(ensureAssignableTarget)
  await conn.execute('DELETE FROM agreement_raci WHERE agreement_version_id = ?', [agreementVersionId])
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
  requireExactlyOneAccountable(assignments)
  assignments.forEach(ensureAssignableTarget)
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
