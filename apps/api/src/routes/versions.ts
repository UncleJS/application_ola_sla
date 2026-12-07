// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { RowDataPacket } from 'mysql2'
import { writeAudit } from '../audit'
import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { withTransaction } from '../db/pool'
import { resetApprovalsAfterEdit, voidApprovals } from '../domain/approvals'
import { EDITABLE_STATUSES, assertCanMutateAgreement, lockEditableVersion, lockVersion } from '../domain/locking'
import { replaceVersionParties, replaceVersionRaci, replaceVersionServices } from '../domain/raci'
import { getAgreementDetail } from '../domain/readModels'
import { effectiveFromProblem, reconcileActiveVersions } from '../domain/reconcile'
import { Id, OptText, PartyLink, RaciAssignment, VersionContentFields } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { assertOptionalIsoDate, parseId, validateApproverIds } from '../lib/validation'

// ── Agreement versions: content, RACI, status ─────────────────────────────────

/** Statuses a version may return to DRAFT from. */
const RETURNABLE_TO_DRAFT = new Set(['UNDER_REVIEW', 'REJECTED'])

export const versionRoutes = (app: BaseApp) =>
  app
  .put(
    '/agreement-versions/:agreementVersionId',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      assertOptionalIsoDate(body.effectiveFrom, 'effectiveFrom')
      assertOptionalIsoDate(body.reviewDueDate, 'reviewDueDate')
      const lookups = await getLookupIds()

      const agreementId = await withTransaction(async ({ conn, tx }) => {
        const version = await lockEditableVersion(conn, versionId, actor, lookups)
        // Omitted optional fields keep their stored value; null clears them.
        const optionalColumns: Array<[string, string | number | null | undefined]> = [
          ['summary_of_changes', body.summaryOfChanges],
          ['document_body', body.documentBody],
          ['document_format_id', body.documentFormatCode === undefined ? undefined : lookups.documentFormats[body.documentFormatCode]],
          ['effective_from_UTC', body.effectiveFrom],
          ['review_due_date_UTC', body.reviewDueDate],
          ['owner_team_id', body.ownerTeamId],
        ]
        const provided = optionalColumns.filter(([, value]) => value !== undefined)
        await conn.execute(
          `UPDATE agreement_version
             SET version_title = ?,${provided.map(([column]) => ` ${column} = ?,`).join('')}
                 updated_at_UTC = UTC_TIMESTAMP()
           WHERE agreement_version_id = ?`,
          [body.versionTitle, ...provided.map(([, value]) => value ?? null), versionId],
        )

        // Omitted collections are left unchanged; an empty array clears them.
        if (body.serviceIds !== undefined) await replaceVersionServices(conn, versionId, body.serviceIds)
        if (body.partyLinks !== undefined) await replaceVersionParties(conn, versionId, body.partyLinks)
        if (body.raciAssignments !== undefined) await replaceVersionRaci(conn, versionId, body.raciAssignments, lookups)
        await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)

        await writeAudit(tx, 'agreement_version', versionId, 'UPDATE', actor.userAccountId, null, body)
        return version.agreementId
      })
      return getAgreementDetail(agreementId)
    },
    {
      body: t.Object({
        ...VersionContentFields,
        raciAssignments: t.Optional(t.Array(RaciAssignment, { maxItems: 200 })),
      }),
    },
  )
  .put(
    '/agreement-versions/:agreementVersionId/raci',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const lookups = await getLookupIds()
      const agreementId = await withTransaction(async ({ conn, tx }) => {
        const version = await lockEditableVersion(conn, versionId, actor, lookups)
        await replaceVersionRaci(conn, versionId, body.assignments, lookups)
        await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
        await writeAudit(tx, 'agreement_raci', versionId, 'REPLACE', actor.userAccountId, null, body)
        return version.agreementId
      })
      return getAgreementDetail(agreementId)
    },
    { body: t.Object({ assignments: t.Array(RaciAssignment, { maxItems: 200 }) }) },
  )
  .put(
    '/agreement-versions/:agreementVersionId/parties',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const lookups = await getLookupIds()
      const agreementId = await withTransaction(async ({ conn, tx }) => {
        const version = await lockEditableVersion(conn, versionId, actor, lookups)
        await replaceVersionParties(conn, versionId, body.parties)
        await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
        await writeAudit(tx, 'agreement_party', versionId, 'REPLACE', actor.userAccountId, null, body)
        return version.agreementId
      })
      return getAgreementDetail(agreementId)
    },
    { body: t.Object({ parties: t.Array(PartyLink, { maxItems: 200 }) }) },
  )
  .post(
    '/agreement-versions/:agreementVersionId/status',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const lookups = await getLookupIds()

      const agreementId = await withTransaction(async ({ conn, tx }) => {
        const { version, agreementRow } = await lockVersion(conn, versionId, lookups)
        assertCanMutateAgreement(actor, agreementRow)
        const from = version.statusCode
        const target = body.statusCode
        let approverIds: number[] | undefined

        if (target === 'UNDER_REVIEW') {
          if (!EDITABLE_STATUSES.has(from)) {
            throw new HttpError(409, `A ${from} version cannot be submitted for review.`)
          }
          const requested = (body.approverUserIds ?? []).map(Number)
          const [activeRows] = requested.length > 0
            ? await conn.query<RowDataPacket[]>('SELECT user_account_id FROM user_account WHERE user_account_id IN (?) AND archived_at_UTC IS NULL', [requested])
            : [[] as RowDataPacket[]]
          approverIds = validateApproverIds(requested, actor.userAccountId, new Set(activeRows.map((row) => Number(row.user_account_id))))

          // Every active measure needs exactly one Accountable RACI.
          const [missingRows] = await conn.execute<RowDataPacket[]>(
            'SELECT measure_name FROM vw_measures_missing_accountable WHERE agreement_version_id = ?',
            [versionId],
          )
          if (missingRows.length > 0) {
            const names = missingRows.map((row) => row.measure_name).join(', ')
            throw new HttpError(422, `The following measures are missing an Accountable RACI assignment: ${names}`)
          }

          // An approved version must be able to become ACTIVE (see reconcile).
          const dateProblem = await effectiveFromProblem(conn, versionId, lookups)
          if (dateProblem) throw new HttpError(422, dateProblem)

          // A new review round: earlier approvals become history.
          await voidApprovals(conn, versionId, lookups, false)
          await conn.execute('UPDATE agreement_version SET agreement_status_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?', [lookups.agreementStatuses.UNDER_REVIEW, versionId])
          for (const approverUserId of approverIds) {
            await conn.execute(
              'INSERT INTO agreement_approval (agreement_version_id, approver_user_id, approval_status_id) VALUES (?, ?, ?)',
              [versionId, approverUserId, lookups.approvalStatuses.PENDING],
            )
          }
        } else if (target === 'DRAFT') {
          // Only a version in review (withdrawn) or a rejected one goes back to
          // DRAFT; DRAFT -> DRAFT is not a transition.
          if (!RETURNABLE_TO_DRAFT.has(from)) {
            throw new HttpError(409, from === 'DRAFT' ? 'The version is already a DRAFT.' : `A ${from} version cannot return to DRAFT.`)
          }
          if (from === 'UNDER_REVIEW') await voidApprovals(conn, versionId, lookups, true)
          await conn.execute('UPDATE agreement_version SET agreement_status_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?', [lookups.agreementStatuses.DRAFT, versionId])
        } else {
          // RETIRED: any version that is not already retired or superseded,
          // including APPROVED and ACTIVE ones.
          if (from === 'RETIRED' || from === 'SUPERSEDED') {
            throw new HttpError(409, `A ${from} version cannot be retired.`)
          }
          if (from === 'UNDER_REVIEW') await voidApprovals(conn, versionId, lookups, true)
          await conn.execute(
            'UPDATE agreement_version SET agreement_status_id = ?, is_current = 0, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
            [lookups.agreementStatuses.RETIRED, versionId],
          )
          if (agreementRow.currentVersionId === versionId) {
            // Repoint to the best remaining version (ACTIVE first, then the
            // newest non-retired, non-superseded one), or clear it.
            const [replacementRows] = await conn.execute<RowDataPacket[]>(
              `SELECT agreement_version_id FROM agreement_version
                WHERE agreement_id = ? AND agreement_version_id <> ? AND agreement_status_id NOT IN (?, ?)
                ORDER BY (agreement_status_id = ?) DESC, version_number DESC LIMIT 1`,
              [version.agreementId, versionId, lookups.agreementStatuses.RETIRED, lookups.agreementStatuses.SUPERSEDED, lookups.agreementStatuses.ACTIVE],
            )
            const replacementId = replacementRows[0] ? Number(replacementRows[0].agreement_version_id) : null
            await conn.execute('UPDATE agreement SET current_version_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_id = ?', [replacementId, version.agreementId])
            if (replacementId !== null) {
              await conn.execute('UPDATE agreement_version SET is_current = 1 WHERE agreement_version_id = ?', [replacementId])
            }
          }
        }

        await writeAudit(tx, 'agreement_version', versionId, 'STATUS_CHANGE', actor.userAccountId, { statusCode: from }, {
          statusCode: target,
          comment: body.comment ?? null,
          approverUserIds: approverIds,
        })
        return version.agreementId
      })

      if (body.statusCode === 'RETIRED') await reconcileActiveVersions(agreementId)
      return getAgreementDetail(agreementId)
    },
    {
      body: t.Object({
        statusCode: t.Union([t.Literal('DRAFT'), t.Literal('UNDER_REVIEW'), t.Literal('RETIRED')]),
        comment: OptText,
        approverUserIds: t.Optional(t.Array(Id, { maxItems: 50 })),
      }),
    },
  )
