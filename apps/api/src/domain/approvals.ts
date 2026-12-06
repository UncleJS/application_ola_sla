// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import type { Lookups } from '../db/lookups'
import type { LockedVersion } from './locking'

/** Void the current review round's approvals (optionally only the PENDING ones). */
export async function voidApprovals(conn: PoolConnection, versionId: number, lookups: Lookups, onlyPending: boolean) {
  await conn.execute(
    `UPDATE agreement_approval SET voided_at_UTC = UTC_TIMESTAMP()
      WHERE agreement_version_id = ? AND voided_at_UTC IS NULL${onlyPending ? ' AND approval_status_id = ?' : ''}`,
    onlyPending ? [versionId, lookups.approvalStatuses.PENDING] : [versionId],
  )
}

/**
 * Content changed while UNDER_REVIEW: decisions already given no longer apply.
 * The current round is voided (kept as history) and every assigned approver
 * who is still an active user gets a fresh PENDING approval. Archived
 * approvers are dropped. If no active approver remains, the version goes back
 * to DRAFT (audited) so it can be resubmitted with new approvers.
 */
export async function resetApprovalsAfterEdit(conn: PoolConnection, version: LockedVersion, lookups: Lookups, actorUserId: number) {
  if (version.statusCode !== 'UNDER_REVIEW') return
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT aa.approver_user_id, aa.approval_status_id, (ua.archived_at_UTC IS NULL) AS approver_active
       FROM agreement_approval aa
       INNER JOIN user_account ua ON ua.user_account_id = aa.approver_user_id
      WHERE aa.agreement_version_id = ? AND aa.voided_at_UTC IS NULL
      FOR UPDATE`,
    [version.agreementVersionId],
  )
  const decided = rows.some((row) => row.approval_status_id !== lookups.approvalStatuses.PENDING)
  const hasArchived = rows.some((row) => Number(row.approver_active) !== 1)
  if (!decided && !hasArchived && rows.length > 0) return

  await voidApprovals(conn, version.agreementVersionId, lookups, false)
  const approverIds = [...new Set(rows.filter((row) => Number(row.approver_active) === 1).map((row) => Number(row.approver_user_id)))]

  if (approverIds.length === 0) {
    await conn.execute(
      'UPDATE agreement_version SET agreement_status_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
      [lookups.agreementStatuses.DRAFT, version.agreementVersionId],
    )
    await conn.execute(
      `INSERT INTO audit_log (entity_type, entity_id, action_type, old_data, new_data, changed_by_user_id, changed_at_UTC)
       VALUES ('agreement_version', ?, 'STATUS_CHANGE', JSON_OBJECT('statusCode', 'UNDER_REVIEW'),
               JSON_OBJECT('statusCode', 'DRAFT', 'comment', 'Returned to DRAFT: no active approvers remain after the edit.'), ?, UTC_TIMESTAMP())`,
      [version.agreementVersionId, actorUserId],
    )
    return
  }

  for (const approverUserId of approverIds) {
    await conn.execute(
      'INSERT INTO agreement_approval (agreement_version_id, approver_user_id, approval_status_id) VALUES (?, ?, ?)',
      [version.agreementVersionId, approverUserId, lookups.approvalStatuses.PENDING],
    )
  }
}
