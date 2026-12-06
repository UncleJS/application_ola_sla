// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  agreementMeasure,
  agreementMeasureHistory,
  agreementMeasureRaci,
  measureCategory,
  measurementFrequency,
  measurementUnit,
  raciRole,
} from '@application-ola-sla/db'
import { writeAudit } from '../audit'
import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { db, onDuplicate, withTransaction } from '../db/pool'
import { resetApprovalsAfterEdit } from '../domain/approvals'
import { lockEditableVersion } from '../domain/locking'
import {
  DUPLICATE_MEASURE,
  archiveMeasure,
  lockMeasure,
  measureUpdateValues,
  measureValues,
  selectMeasureRow,
  writeMeasureHistory,
} from '../domain/measures'
import { replaceMeasureRaci } from '../domain/raci'
import { measureColumns, measureRaciColumns } from '../domain/readModels'
import { ArchiveBody, MeasureBody, RaciAssignment } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { extractInsertId } from '../lib/util'
import { parseId } from '../lib/validation'

export const measureRoutes = (app: BaseApp) =>
  app
  // ── Measures ──────────────────────────────────────────────────────────────
  .get(
    '/agreement-versions/:agreementVersionId/measures',
    async ({ params, query }) => {
      const versionId = parseId(params.agreementVersionId)
      const includeArchived = query.includeArchived === 'true'
      const measures = await db
        .select(measureColumns)
        .from(agreementMeasure)
        .leftJoin(measureCategory, eq(agreementMeasure.measureCategoryId, measureCategory.measureCategoryId))
        .leftJoin(measurementUnit, eq(agreementMeasure.measurementUnitId, measurementUnit.measurementUnitId))
        .leftJoin(measurementFrequency, eq(agreementMeasure.measurementFrequencyId, measurementFrequency.measurementFrequencyId))
        .where(includeArchived
          ? eq(agreementMeasure.agreementVersionId, versionId)
          : and(eq(agreementMeasure.agreementVersionId, versionId), isNull(agreementMeasure.archivedAt)))
        .orderBy(agreementMeasure.sortOrder, agreementMeasure.agreementMeasureId)

      if (measures.length === 0) return { items: [] }

      const raciRows = await db
        .select(measureRaciColumns)
        .from(agreementMeasureRaci)
        .innerJoin(raciRole, eq(agreementMeasureRaci.raciRoleId, raciRole.raciRoleId))
        .where(inArray(agreementMeasureRaci.agreementMeasureId, measures.map((m) => m.agreementMeasureId)))

      return {
        items: measures.map((m) => ({
          ...m,
          raciAssignments: raciRows.filter((r) => r.agreementMeasureId === m.agreementMeasureId),
        })),
      }
    },
    { query: t.Object({ includeArchived: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])) }) },
  )
  .post(
    '/agreement-versions/:agreementVersionId/measures',
    async ({ params, body, authUser, set }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const values = measureValues(body)
      const lookups = await getLookupIds()

      const measureId = await onDuplicate(() => withTransaction(async ({ conn, tx }) => {
        const version = await lockEditableVersion(conn, versionId, actor, lookups)
        const id = extractInsertId(await tx.insert(agreementMeasure).values({ agreementVersionId: versionId, ...values }))
        await writeMeasureHistory(tx, id, 'CREATE', await selectMeasureRow(tx, id), actor.userAccountId)
        await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
        return id
      }), DUPLICATE_MEASURE)

      set.status = 201
      return { agreementMeasureId: measureId }
    },
    { body: MeasureBody },
  )
  .put(
    '/agreement-versions/:agreementVersionId/measures/:measureId',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const measureId = parseId(params.measureId)
      const values = measureUpdateValues(body)
      const lookups = await getLookupIds()

      await onDuplicate(() => withTransaction(async ({ conn, tx }) => {
        const version = await lockEditableVersion(conn, versionId, actor, lookups)
        const { archived } = await lockMeasure(conn, versionId, measureId)
        if (archived) throw new HttpError(409, 'Archived measures cannot be edited. Restore it first.')
        const before = await selectMeasureRow(tx, measureId)
        await tx.update(agreementMeasure).set({ ...values, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(agreementMeasure.agreementMeasureId, measureId))
        // History is written after the update, with the stored result.
        await writeMeasureHistory(tx, measureId, 'UPDATE', { before, after: await selectMeasureRow(tx, measureId) }, actor.userAccountId)
        await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
      }), DUPLICATE_MEASURE)

      return { agreementMeasureId: measureId }
    },
    { body: MeasureBody },
  )
  .post(
    '/agreement-versions/:agreementVersionId/measures/:measureId/archive',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      return archiveMeasure(parseId(params.agreementVersionId), parseId(params.measureId), body?.reason, actor)
    },
    { body: ArchiveBody },
  )
  // DELETE is kept for compatibility: it archives (measures are never hard-deleted).
  .delete('/agreement-versions/:agreementVersionId/measures/:measureId', async ({ params, authUser, set }) => {
    const actor = requireUser(authUser)
    await archiveMeasure(parseId(params.agreementVersionId), parseId(params.measureId), null, actor)
    set.status = 204
    return null
  })
  .post('/agreement-versions/:agreementVersionId/measures/:measureId/restore', async ({ params, authUser }) => {
    const actor = requireUser(authUser)
    const versionId = parseId(params.agreementVersionId)
    const measureId = parseId(params.measureId)
    const lookups = await getLookupIds()

    await withTransaction(async ({ conn, tx }) => {
      const version = await lockEditableVersion(conn, versionId, actor, lookups)
      const { archived } = await lockMeasure(conn, versionId, measureId)
      if (!archived) throw new HttpError(409, 'Measure is not archived.')
      await onDuplicate(
        () => tx.update(agreementMeasure).set({ archivedAt: null, archivedReason: null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(agreementMeasure.agreementMeasureId, measureId)),
        'Cannot restore: an active measure with the same name already exists on this version.',
      )
      await writeMeasureHistory(tx, measureId, 'RESTORE', await selectMeasureRow(tx, measureId), actor.userAccountId)
      await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
    })
    return { agreementMeasureId: measureId }
  })
  .put(
    '/agreement-versions/:agreementVersionId/measures/:measureId/raci',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const measureId = parseId(params.measureId)
      const lookups = await getLookupIds()

      await withTransaction(async ({ conn, tx }) => {
        const version = await lockEditableVersion(conn, versionId, actor, lookups)
        const { archived } = await lockMeasure(conn, versionId, measureId)
        if (archived) throw new HttpError(409, 'Archived measures cannot be edited. Restore it first.')
        await replaceMeasureRaci(conn, measureId, body.assignments, lookups)
        await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
        await writeAudit(tx, 'agreement_measure_raci', measureId, 'REPLACE', actor.userAccountId, null, body)
      })
      return { agreementMeasureId: measureId }
    },
    { body: t.Object({ assignments: t.Array(RaciAssignment, { maxItems: 200 }) }) },
  )
  .get('/agreement-versions/:agreementVersionId/measures/:measureId/history', async ({ params }) => {
    const versionId = parseId(params.agreementVersionId)
    const measureId = parseId(params.measureId)
    const [measure] = await db
      .select({ id: agreementMeasure.agreementMeasureId })
      .from(agreementMeasure)
      .where(and(eq(agreementMeasure.agreementMeasureId, measureId), eq(agreementMeasure.agreementVersionId, versionId)))
      .limit(1)
    if (!measure) throw new HttpError(404, 'Measure not found on this version.')
    const rows = await db
      .select()
      .from(agreementMeasureHistory)
      .where(eq(agreementMeasureHistory.agreementMeasureId, measureId))
      .orderBy(desc(agreementMeasureHistory.changedAt), desc(agreementMeasureHistory.agreementMeasureHistoryId))
    return { items: rows }
  })
