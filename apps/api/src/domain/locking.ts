// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import type { AuthUser } from '../auth/guard'
import type { Lookups } from '../db/lookups'
import { HttpError } from '../lib/errors'

export type LockedAgreement = {
  agreementId: number
  owningTeamId: number | null
  createdByUserId: number
  currentVersionId: number | null
  archivedAt: Date | null
}

export type LockedVersion = {
  agreementVersionId: number
  agreementId: number
  versionNumber: number
  statusCode: string
  approvalDate: Date | null
}

/** Lock the agreement row (FOR UPDATE). Always taken before any version row. */
export async function lockAgreement(conn: PoolConnection, agreementId: number): Promise<LockedAgreement> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT agreement_id, owning_team_id, created_by_user_id, current_version_id, archived_at_UTC
       FROM agreement WHERE agreement_id = ? FOR UPDATE`,
    [agreementId],
  )
  const row = rows[0]
  if (!row) throw new HttpError(404, 'Agreement not found.')
  return {
    agreementId: row.agreement_id,
    owningTeamId: row.owning_team_id,
    createdByUserId: row.created_by_user_id,
    currentVersionId: row.current_version_id,
    archivedAt: row.archived_at_UTC,
  }
}

/** Lock a version and its agreement (agreement first, for a stable lock order). */
export async function lockVersion(conn: PoolConnection, versionId: number, lookups: Lookups) {
  const [probe] = await conn.execute<RowDataPacket[]>('SELECT agreement_id FROM agreement_version WHERE agreement_version_id = ?', [versionId])
  if (!probe[0]) throw new HttpError(404, 'Agreement version not found.')
  const agreementRow = await lockAgreement(conn, probe[0].agreement_id)

  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT agreement_version_id, agreement_id, version_number, agreement_status_id, approval_date_UTC
       FROM agreement_version WHERE agreement_version_id = ? FOR UPDATE`,
    [versionId],
  )
  const row = rows[0]
  if (!row) throw new HttpError(404, 'Agreement version not found.')
  const version: LockedVersion = {
    agreementVersionId: row.agreement_version_id,
    agreementId: row.agreement_id,
    versionNumber: row.version_number,
    statusCode: lookups.agreementStatusCodes[row.agreement_status_id],
    approvalDate: row.approval_date_UTC ?? null,
  }
  return { version, agreementRow }
}

/**
 * Who may change an agreement, its versions, RACI and measures:
 * administrators, or members of the owning team. When an agreement has no
 * owning team, its creator may change it.
 */
export function assertCanMutateAgreement(authUser: AuthUser, agreementRow: LockedAgreement) {
  if (agreementRow.archivedAt) {
    throw new HttpError(409, 'Archived agreements are read-only.')
  }
  assertAgreementPermission(authUser, agreementRow)
}

/**
 * The ownership half of assertCanMutateAgreement, without the archived check:
 * archive and restore act on the archived flag itself, so they need only this.
 */
export function assertAgreementPermission(authUser: AuthUser, agreementRow: LockedAgreement) {
  if (authUser.isAdmin) return
  const allowed = agreementRow.owningTeamId != null
    ? authUser.internalTeamId != null && authUser.internalTeamId === agreementRow.owningTeamId
    : agreementRow.createdByUserId === authUser.userAccountId
  if (!allowed) {
    throw new HttpError(403, 'Only administrators or members of the owning team can modify this agreement.')
  }
}

export const EDITABLE_STATUSES = new Set(['DRAFT', 'UNDER_REVIEW', 'REJECTED'])

/** Lock a version for a content change: must be editable and the caller authorised. */
export async function lockEditableVersion(conn: PoolConnection, versionId: number, authUser: AuthUser, lookups: Lookups) {
  const locked = await lockVersion(conn, versionId, lookups)
  assertCanMutateAgreement(authUser, locked.agreementRow)
  if (!EDITABLE_STATUSES.has(locked.version.statusCode)) {
    throw new HttpError(409, 'Approved, active, retired, and superseded versions are immutable.')
  }
  return locked.version
}
