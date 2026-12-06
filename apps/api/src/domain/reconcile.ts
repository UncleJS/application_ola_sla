// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import { getLookupIds, type Lookups } from '../db/lookups'
import { pool, withTransaction } from '../db/pool'
import { lockAgreement } from './locking'

// ── Active-version reconciliation ─────────────────────────────────────────────

/**
 * Make the right version ACTIVE for one agreement (caller holds a transaction).
 * Deterministic: among APPROVED versions whose effective_from_UTC has arrived
 * (UTC) and the ACTIVE version, the winner is the latest effective_from_UTC, then
 * the highest version_number. Every other ACTIVE or arrived APPROVED version
 * becomes SUPERSEDED. Writes only when something actually changes.
 */
export async function reconcileAgreement(conn: PoolConnection, agreementId: number, lookups: Lookups) {
  const approvedId = lookups.agreementStatuses.APPROVED
  const activeId = lookups.agreementStatuses.ACTIVE
  const supersededId = lookups.agreementStatuses.SUPERSEDED

  const agreementRow = await lockAgreement(conn, agreementId)
  if (agreementRow.archivedAt) return

  const [candidates] = await conn.execute<RowDataPacket[]>(
    `SELECT agreement_version_id, agreement_status_id, is_current
       FROM agreement_version
      WHERE agreement_id = ?
        AND (agreement_status_id = ?
             OR (agreement_status_id = ? AND effective_from_UTC IS NOT NULL AND effective_from_UTC <= UTC_DATE()))
      ORDER BY effective_from_UTC DESC, version_number DESC, agreement_version_id DESC
      FOR UPDATE`,
    [agreementId, activeId, approvedId],
  )
  const winner = candidates[0]
  if (!winner) return
  const winnerId = Number(winner.agreement_version_id)

  const losers = candidates.slice(1).map((row) => Number(row.agreement_version_id))
  for (const loserId of losers) {
    await conn.execute(
      'UPDATE agreement_version SET agreement_status_id = ?, is_current = 0, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
      [supersededId, loserId],
    )
    await conn.execute(
      `INSERT INTO audit_log (entity_type, entity_id, action_type, old_data, new_data, changed_by_user_id, changed_at_UTC)
       VALUES ('agreement_version', ?, 'SUPERSEDE', NULL, JSON_OBJECT('supersededBy', ?), NULL, UTC_TIMESTAMP())`,
      [loserId, winnerId],
    )
  }

  if (winner.agreement_status_id !== activeId || Number(winner.is_current) !== 1) {
    await conn.execute(
      'UPDATE agreement_version SET agreement_status_id = ?, is_current = 1, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
      [activeId, winnerId],
    )
    if (winner.agreement_status_id !== activeId) {
      await conn.execute(
        `INSERT INTO audit_log (entity_type, entity_id, action_type, old_data, new_data, changed_by_user_id, changed_at_UTC)
         VALUES ('agreement_version', ?, 'ACTIVATE', NULL, NULL, NULL, UTC_TIMESTAMP())`,
        [winnerId],
      )
    }
  }

  await conn.execute(
    'UPDATE agreement_version SET is_current = 0 WHERE agreement_id = ? AND agreement_version_id <> ? AND is_current <> 0',
    [agreementId, winnerId],
  )
  if (agreementRow.currentVersionId !== winnerId) {
    await conn.execute('UPDATE agreement SET current_version_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_id = ?', [winnerId, agreementId])
  }
}

/**
 * Why a version may not (yet) be approved because of its effective date, or
 * null when it is fine. Approving needs an effectiveFrom, and it may not be
 * earlier than the effectiveFrom of the agreement's ACTIVE version: such a
 * version would lose the reconcile winner selection above and be SUPERSEDED
 * the moment it was approved. An equal date is allowed (the higher
 * version_number wins the tie).
 */
export async function effectiveFromProblem(conn: PoolConnection, versionId: number, lookups: Lookups): Promise<string | null> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT DATE_FORMAT(v.effective_from_UTC, '%Y-%m-%d') AS effective_from,
            (SELECT DATE_FORMAT(MAX(a.effective_from_UTC), '%Y-%m-%d')
               FROM agreement_version a
              WHERE a.agreement_id = v.agreement_id
                AND a.agreement_status_id = ?
                AND a.agreement_version_id <> v.agreement_version_id) AS active_effective_from
       FROM agreement_version v
      WHERE v.agreement_version_id = ?`,
    [lookups.agreementStatuses.ACTIVE, versionId],
  )
  const row = rows[0]
  if (!row) return null
  const effectiveFrom = row.effective_from as string | null
  const activeEffectiveFrom = row.active_effective_from as string | null
  if (effectiveFrom === null) return 'effectiveFrom is required before a version can be submitted for review or approved.'
  if (activeEffectiveFrom !== null && effectiveFrom < activeEffectiveFrom) {
    return `effectiveFrom (${effectiveFrom}) is earlier than the effectiveFrom of the current ACTIVE version (${activeEffectiveFrom}); once approved, this version would be superseded immediately. Use ${activeEffectiveFrom} or later.`
  }
  return null
}

/**
 * Reconcile ACTIVE versions. Runs at startup, on an hourly timer (so future
 * effective dates take effect), and after state changes, never on reads.
 */
export async function reconcileActiveVersions(onlyAgreementId?: number) {
  const lookups = await getLookupIds()
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT av.agreement_id
       FROM agreement_version av
       INNER JOIN agreement a ON a.agreement_id = av.agreement_id AND a.archived_at_UTC IS NULL
      WHERE av.agreement_status_id = ? AND av.effective_from_UTC IS NOT NULL AND av.effective_from_UTC <= UTC_DATE()
        ${onlyAgreementId === undefined ? '' : 'AND av.agreement_id = ?'}
      ORDER BY av.agreement_id`,
    onlyAgreementId === undefined ? [lookups.agreementStatuses.APPROVED] : [lookups.agreementStatuses.APPROVED, onlyAgreementId],
  )
  for (const row of rows) {
    await withTransaction(({ conn }) => reconcileAgreement(conn, Number(row.agreement_id), lookups))
  }
}
