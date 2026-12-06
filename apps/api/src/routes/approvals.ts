// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { RowDataPacket } from 'mysql2'
import { writeAudit } from '../audit'
import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { withTransaction } from '../db/pool'
import { voidApprovals } from '../domain/approvals'
import { lockVersion } from '../domain/locking'
import { getAgreementDetail } from '../domain/readModels'
import { effectiveFromProblem, reconcileActiveVersions } from '../domain/reconcile'
import { OptText } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { parseId } from '../lib/validation'

export const approvalRoutes = (app: BaseApp) =>
  app
  .post(
    '/agreement-versions/:agreementVersionId/approvals',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const lookups = await getLookupIds()
      const pendingId = lookups.approvalStatuses.PENDING
      const approvedId = lookups.approvalStatuses.APPROVED

      // The version row is locked FOR UPDATE, so two approvers deciding
      // concurrently are serialised and cannot both miss the final state.
      const outcome = await withTransaction(async ({ conn, tx }) => {
        const { version, agreementRow } = await lockVersion(conn, versionId, lookups)
        if (agreementRow.archivedAt) throw new HttpError(409, 'Archived agreements are read-only.')
        if (version.statusCode !== 'UNDER_REVIEW') {
          throw new HttpError(409, 'This version is not under review.')
        }

        const [rows] = await conn.execute<RowDataPacket[]>(
          'SELECT agreement_approval_id, approver_user_id, approval_status_id FROM agreement_approval WHERE agreement_version_id = ? AND voided_at_UTC IS NULL FOR UPDATE',
          [versionId],
        )
        const mine = rows.find((row) => Number(row.approver_user_id) === actor.userAccountId)
        if (!mine) {
          throw new HttpError(403, 'Authenticated user is not an assigned approver for this version.')
        }
        if (mine.approval_status_id !== pendingId) {
          throw new HttpError(409, 'You have already recorded a decision for this review.')
        }

        await conn.execute(
          'UPDATE agreement_approval SET approval_status_id = ?, approval_comment = ?, actioned_at_UTC = UTC_TIMESTAMP() WHERE agreement_approval_id = ?',
          [lookups.approvalStatuses[body.decision], body.comment ?? null, mine.agreement_approval_id],
        )

        let becameApproved = false
        if (body.decision === 'APPROVED') {
          const allApproved = rows.every((row) => row === mine || row.approval_status_id === approvedId)
          if (allApproved) {
            // Measures may have changed while under review (e.g. a measure
            // created or restored before anyone had decided). Re-check that
            // every active measure has an Accountable RACI; throwing rolls the
            // whole decision back, so this approval stays PENDING.
            const [missingRows] = await conn.execute<RowDataPacket[]>(
              'SELECT measure_name FROM vw_measures_missing_accountable WHERE agreement_version_id = ?',
              [versionId],
            )
            if (missingRows.length > 0) {
              const names = missingRows.map((row) => row.measure_name).join(', ')
              throw new HttpError(
                409,
                `The version cannot be approved: the following measures are missing an Accountable RACI assignment: ${names}. Fix them first; your approval was not recorded.`,
              )
            }
            // The effective date may have been edited (or another version
            // activated) since submission: re-check it too.
            const dateProblem = await effectiveFromProblem(conn, versionId, lookups)
            if (dateProblem) {
              throw new HttpError(409, `The version cannot be approved: ${dateProblem} Your approval was not recorded.`)
            }
            await conn.execute(
              'UPDATE agreement_version SET agreement_status_id = ?, approval_date_UTC = UTC_TIMESTAMP(), updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
              [lookups.agreementStatuses.APPROVED, versionId],
            )
            becameApproved = true
          }
        } else {
          // REJECTED or RETURNED_FOR_REWORK: the version leaves review and
          // the approvals still pending are voided.
          await conn.execute(
            'UPDATE agreement_version SET agreement_status_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
            [lookups.agreementStatuses.REJECTED, versionId],
          )
          await voidApprovals(conn, versionId, lookups, true)
        }

        await writeAudit(tx, 'agreement_approval', versionId, 'DECISION', actor.userAccountId, null, body)
        return { agreementId: version.agreementId, becameApproved }
      })

      if (outcome.becameApproved) await reconcileActiveVersions(outcome.agreementId)
      return getAgreementDetail(outcome.agreementId)
    },
    {
      body: t.Object({
        decision: t.Union([t.Literal('APPROVED'), t.Literal('REJECTED'), t.Literal('RETURNED_FOR_REWORK')]),
        comment: OptText,
      }),
    },
  )
