// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import { writeAudit } from '../audit'
import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { onDuplicate, queryRows, withTransaction } from '../db/pool'
import { assertAgreementPermission, assertCanMutateAgreement, lockAgreement } from '../domain/locking'
import {
  replaceVersionParties,
  replaceVersionRaci,
  replaceVersionServices,
  validatePartyLinks,
  validateRaciAssignments,
} from '../domain/raci'
import { reconcileActiveVersions } from '../domain/reconcile'
import { getAgreementDetail } from '../domain/readModels'
import { Name, OptId, OptText, Pagination, RaciAssignment, VersionContentFields } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { assertOptionalIsoDate, nextVersionNumber, parseId, parseIntParam } from '../lib/validation'

export const agreementRoutes = (app: BaseApp) =>
  app
  // ── Agreements ────────────────────────────────────────────────────────────
  .get(
    '/agreements',
    async ({ query }) => {
      const limit = parseIntParam(query.limit, 500, 1, 1000, 'limit')
      const offset = parseIntParam(query.offset, 0, 0, 1_000_000, 'offset')
      const includeArchived = query.includeArchived === 'true'
      const items = includeArchived
        ? await queryRows('SELECT * FROM vw_all_agreements ORDER BY updated_at_UTC DESC LIMIT ? OFFSET ?', [limit, offset])
        : await queryRows('SELECT * FROM vw_current_agreements ORDER BY updated_at_UTC DESC LIMIT ? OFFSET ?', [limit, offset])
      return { items, limit, offset }
    },
    {
      query: t.Object({
        ...Pagination.properties,
        includeArchived: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])),
      }),
    },
  )
  .get(
    '/agreements/next-code',
    async ({ query }) => {
      const type = query.type.toUpperCase()
      if (type !== 'SLA' && type !== 'OLA') {
        throw new HttpError(422, 'type must be SLA or OLA')
      }
      const rows = await queryRows('SELECT agreement_code FROM agreement WHERE agreement_code REGEXP ?', [`^${type}-[0-9]+$`])
      const maxNum = rows.reduce((max, row) => Math.max(max, Number(String(row.agreement_code).split('-')[1]) || 0), 0)
      return { code: `${type}-${String(maxNum + 1).padStart(4, '0')}` }
    },
    { query: t.Object({ type: t.String({ maxLength: 10 }) }) },
  )
  .post(
    '/agreements',
    async ({ body, authUser, set }) => {
      const actor = requireUser(authUser)
      assertOptionalIsoDate(body.effectiveFrom, 'effectiveFrom')
      assertOptionalIsoDate(body.reviewDueDate, 'reviewDueDate')
      // Non-admins must create agreements owned by their own team: omitting the
      // team (which would make them the creator-owner) or naming another team
      // is refused.
      if (!actor.isAdmin) {
        if (actor.internalTeamId == null) {
          throw new HttpError(403, 'You must belong to a team to create agreements.')
        }
        if (body.owningTeamId == null || body.owningTeamId !== actor.internalTeamId) {
          throw new HttpError(403, 'You can only create agreements owned by your own team.')
        }
      }
      const lookups = await getLookupIds()
      // Reject bad RACI / party lists before any row is written.
      validateRaciAssignments(body.raciAssignments)
      validatePartyLinks(body.partyLinks ?? [])

      const agreementId = await withTransaction(async ({ conn, tx }) => {
        // Only a duplicate on the agreement row itself means "code exists".
        const [agreementInsert] = await onDuplicate(() => conn.execute<ResultSetHeader>(
          `INSERT INTO agreement
            (agreement_type_id, agreement_code, agreement_title, client_id, owning_team_id, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            lookups.agreementTypes[body.agreementTypeCode],
            body.agreementCode.trim(),
            body.agreementTitle,
            body.clientId ?? null,
            body.owningTeamId ?? null,
            actor.userAccountId,
          ],
        ), 'An agreement with this code already exists.')
        const newAgreementId = Number(agreementInsert.insertId)

        const [versionInsert] = await conn.execute<ResultSetHeader>(
          `INSERT INTO agreement_version
            (agreement_id, version_number, agreement_status_id, version_title, summary_of_changes, document_body, document_format_id, effective_from_UTC, review_due_date_UTC, owner_team_id, is_current, created_by_user_id)
           VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            newAgreementId,
            lookups.agreementStatuses.DRAFT,
            body.versionTitle,
            body.summaryOfChanges ?? null,
            body.documentBody ?? null,
            lookups.documentFormats[body.documentFormatCode ?? 'MARKDOWN'],
            body.effectiveFrom ?? null,
            body.reviewDueDate ?? null,
            body.ownerTeamId ?? null,
            actor.userAccountId,
          ],
        )
        const agreementVersionId = Number(versionInsert.insertId)
        await conn.execute('UPDATE agreement SET current_version_id = ? WHERE agreement_id = ?', [agreementVersionId, newAgreementId])

        // A brand-new version has no rows to delete (isNew skips the DELETE).
        await replaceVersionServices(conn, agreementVersionId, body.serviceIds ?? [], { isNew: true })
        await replaceVersionParties(conn, agreementVersionId, body.partyLinks ?? [], { isNew: true })
        await replaceVersionRaci(conn, agreementVersionId, body.raciAssignments, lookups, { isNew: true })

        await writeAudit(tx, 'agreement', newAgreementId, 'CREATE', actor.userAccountId, null, { agreementId: newAgreementId, agreementVersionId, ...body })
        return newAgreementId
      })

      set.status = 201
      return getAgreementDetail(agreementId)
    },
    {
      body: t.Object({
        agreementTypeCode: t.Union([t.Literal('SLA'), t.Literal('OLA')]),
        agreementCode: Name(100),
        agreementTitle: Name(255),
        clientId: OptId,
        owningTeamId: OptId,
        ...VersionContentFields,
        raciAssignments: t.Array(RaciAssignment, { maxItems: 200 }),
      }),
    },
  )
  .get('/agreements/:agreementId', ({ params }) => getAgreementDetail(parseId(params.agreementId)))
  // ── Archive / restore ─────────────────────────────────────────────────────
  // Archiving hides the agreement from lists, the dashboard and pending
  // approvals, and makes it read-only. Version statuses are left as they are,
  // so a restore brings the agreement back exactly as it was.
  .post(
    '/agreements/:agreementId/archive',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const agreementId = parseId(params.agreementId)
      const reason = body.reason.trim()
      await withTransaction(async ({ conn, tx }) => {
        const agreementRow = await lockAgreement(conn, agreementId)
        assertAgreementPermission(actor, agreementRow)
        if (agreementRow.archivedAt) throw new HttpError(409, 'Agreement is already archived.')
        await conn.execute(
          'UPDATE agreement SET archived_at_UTC = UTC_TIMESTAMP(), archived_reason = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_id = ?',
          [reason, agreementId],
        )
        await writeAudit(tx, 'agreement', agreementId, 'ARCHIVE', actor.userAccountId, { archivedAt: null }, { reason })
      })
      return getAgreementDetail(agreementId)
    },
    { body: t.Object({ reason: Name(255) }) },
  )
  .post('/agreements/:agreementId/restore', async ({ params, authUser }) => {
    const actor = requireUser(authUser)
    const agreementId = parseId(params.agreementId)
    await withTransaction(async ({ conn, tx }) => {
      const agreementRow = await lockAgreement(conn, agreementId)
      assertAgreementPermission(actor, agreementRow)
      if (!agreementRow.archivedAt) throw new HttpError(409, 'Agreement is not archived.')
      // The code is unique among active agreements only, so a replacement
      // created while this one was archived blocks the restore.
      await onDuplicate(
        () => conn.execute(
          'UPDATE agreement SET archived_at_UTC = NULL, archived_reason = NULL, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_id = ?',
          [agreementId],
        ),
        'An active agreement already uses this code.',
      )
      await writeAudit(tx, 'agreement', agreementId, 'RESTORE', actor.userAccountId, { archivedAt: agreementRow.archivedAt }, { archivedAt: null })
    })
    // Reconcile skips archived agreements, so an APPROVED version whose
    // effective date passed while archived is activated now, not at the next tick.
    await reconcileActiveVersions(agreementId)
    return getAgreementDetail(agreementId)
  })
  .post(
    '/agreements/:agreementId/versions',
    async ({ params, body, authUser, set }) => {
      const actor = requireUser(authUser)
      const agreementId = parseId(params.agreementId)
      const lookups = await getLookupIds()

      await withTransaction(async ({ conn, tx }) => {
        // Locking the agreement serialises concurrent clones, so MAX+1 is safe.
        const agreementRow = await lockAgreement(conn, agreementId)
        assertCanMutateAgreement(actor, agreementRow)

        let sourceRows: RowDataPacket[]
        if (body.sourceVersionId != null) {
          ;[sourceRows] = await conn.execute<RowDataPacket[]>('SELECT * FROM agreement_version WHERE agreement_version_id = ?', [body.sourceVersionId])
          if (!sourceRows[0]) throw new HttpError(404, 'Source version not found.')
          if (Number(sourceRows[0].agreement_id) !== agreementId) {
            throw new HttpError(422, 'The source version does not belong to this agreement.')
          }
        } else {
          ;[sourceRows] = await conn.execute<RowDataPacket[]>(
            'SELECT * FROM agreement_version WHERE agreement_id = ? ORDER BY is_current DESC, version_number DESC LIMIT 1',
            [agreementId],
          )
          if (!sourceRows[0]) throw new HttpError(404, 'No source version found for cloning.')
        }
        const source = sourceRows[0]

        const [numberRows] = await conn.execute<RowDataPacket[]>('SELECT MAX(version_number) AS max_version FROM agreement_version WHERE agreement_id = ?', [agreementId])
        const newVersionNumber = nextVersionNumber([numberRows[0]?.max_version == null ? null : Number(numberRows[0].max_version)])
        // Cut by code points (VARCHAR counts characters), never inside a surrogate pair.
        const versionTitle = Array.from(body.versionTitle ?? `${source.version_title} (Draft ${newVersionNumber})`)
          .slice(0, 255)
          .join('')

        const [versionInsert] = await conn.execute<ResultSetHeader>(
          `INSERT INTO agreement_version
            (agreement_id, version_number, agreement_status_id, version_title, summary_of_changes, document_body, document_format_id, effective_from_UTC, effective_to_UTC, review_due_date_UTC, owner_team_id, supersedes_version_id, is_current, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [
            agreementId,
            newVersionNumber,
            lookups.agreementStatuses.DRAFT,
            versionTitle,
            body.summaryOfChanges ?? source.summary_of_changes ?? null,
            source.document_body,
            source.document_format_id,
            source.effective_from_UTC,
            source.effective_to_UTC,
            source.review_due_date_UTC,
            source.owner_team_id,
            source.agreement_version_id,
            actor.userAccountId,
          ],
        )
        const newVersionId = Number(versionInsert.insertId)
        const sourceVersionId = Number(source.agreement_version_id)

        await conn.execute(
          `INSERT INTO agreement_service (agreement_version_id, service_id)
           SELECT ?, service_id FROM agreement_service WHERE agreement_version_id = ?`,
          [newVersionId, sourceVersionId],
        )
        await conn.execute(
          `INSERT INTO agreement_party (agreement_version_id, party_type, role_label, client_id, internal_team_id, supplier_id, notes)
           SELECT ?, party_type, role_label, client_id, internal_team_id, supplier_id, notes
           FROM agreement_party WHERE agreement_version_id = ?`,
          [newVersionId, sourceVersionId],
        )
        await conn.execute(
          `INSERT INTO agreement_raci (agreement_version_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
           SELECT ?, raci_role_id, internal_team_id, client_id, supplier_id, notes
           FROM agreement_raci WHERE agreement_version_id = ?`,
          [newVersionId, sourceVersionId],
        )
        // Clone active (non-archived) measures one by one, keeping an
        // old id → new id map, then copy each measure's RACI by that map.
        const [sourceMeasures] = await conn.execute<RowDataPacket[]>(
          'SELECT agreement_measure_id FROM agreement_measure WHERE agreement_version_id = ? AND archived_at_UTC IS NULL ORDER BY agreement_measure_id',
          [sourceVersionId],
        )
        for (const sourceMeasure of sourceMeasures) {
          const oldMeasureId = Number(sourceMeasure.agreement_measure_id)
          const [measureInsert] = await conn.execute<ResultSetHeader>(
            `INSERT INTO agreement_measure (agreement_version_id, measure_category_id, measure_name, measure_description, measurement_unit_id, target_value, threshold_value, higher_is_better, formula, measurement_source, measurement_frequency_id, reporting_period, sort_order)
             SELECT ?, measure_category_id, measure_name, measure_description, measurement_unit_id, target_value, threshold_value, higher_is_better, formula, measurement_source, measurement_frequency_id, reporting_period, sort_order
             FROM agreement_measure WHERE agreement_measure_id = ?`,
            [newVersionId, oldMeasureId],
          )
          const newMeasureId = Number(measureInsert.insertId)
          await conn.execute(
            `INSERT INTO agreement_measure_raci (agreement_measure_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
             SELECT ?, raci_role_id, internal_team_id, client_id, supplier_id, notes
             FROM agreement_measure_raci WHERE agreement_measure_id = ?`,
            [newMeasureId, oldMeasureId],
          )
        }

        await writeAudit(tx, 'agreement_version', newVersionId, 'CLONE', actor.userAccountId, { sourceVersionId }, { newVersionId, versionNumber: newVersionNumber })
      })

      set.status = 201
      return getAgreementDetail(agreementId)
    },
    {
      body: t.Object({
        sourceVersionId: OptId,
        // Omitted or null: a default title is derived; a given title must not be blank.
        versionTitle: t.Optional(t.Nullable(Name(255))),
        summaryOfChanges: OptText,
      }),
    },
  )
