// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { eq, sql } from 'drizzle-orm'
import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import { agreementMeasure, agreementMeasureHistory } from '@application-ola-sla/db'
import type { AuthUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { withTransaction, type Executor } from '../db/pool'
import type { MeasureInput } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { keepIfOmitted } from '../lib/util'
import { parseDecimal } from '../lib/validation'
import { resetApprovalsAfterEdit } from './approvals'
import { lockEditableVersion } from './locking'

export async function selectMeasureRow(exec: Executor, measureId: number) {
  const [row] = await exec.select().from(agreementMeasure).where(eq(agreementMeasure.agreementMeasureId, measureId)).limit(1)
  return row
}

/** Lock a measure on a (locked) version, or 404. */
export async function lockMeasure(conn: PoolConnection, versionId: number, measureId: number) {
  const [rows] = await conn.execute<RowDataPacket[]>(
    'SELECT agreement_measure_id, archived_at_UTC FROM agreement_measure WHERE agreement_measure_id = ? AND agreement_version_id = ? FOR UPDATE',
    [measureId, versionId],
  )
  if (!rows[0]) throw new HttpError(404, 'Measure not found on this version.')
  return { archived: rows[0].archived_at_UTC !== null }
}

export async function writeMeasureHistory(exec: Executor, measureId: number, changeType: string, snapshot: unknown, userId: number | null) {
  await exec.insert(agreementMeasureHistory).values({
    agreementMeasureId: measureId,
    changeType,
    snapshot: snapshot as never,
    changedByUserId: userId,
    changedAt: sql`UTC_TIMESTAMP()`,
  })
}

/** true/false → 1/0; null stays null (automatic); undefined stays undefined (keep). */
const directionValue = (value: boolean | null | undefined) => (value == null ? value : value ? 1 : 0)

export function measureValues(body: MeasureInput) {
  return {
    measureCategoryId: body.measureCategoryId ?? null,
    measureName: body.measureName,
    measureDescription: body.measureDescription ?? null,
    measurementUnitId: body.measurementUnitId ?? null,
    targetValue: parseDecimal(body.targetValue, 'targetValue'),
    thresholdValue: parseDecimal(body.thresholdValue, 'thresholdValue'),
    higherIsBetter: directionValue(body.higherIsBetter) ?? null,
    formula: body.formula ?? null,
    measurementSource: body.measurementSource ?? null,
    measurementFrequencyId: body.measurementFrequencyId ?? null,
    reportingPeriod: body.reportingPeriod ?? null,
    sortOrder: Math.trunc(body.sortOrder ?? 0),
  }
}

/** PUT variant: omitted optional fields keep their stored value; null clears. */
export function measureUpdateValues(body: MeasureInput) {
  return {
    measureName: body.measureName,
    ...keepIfOmitted({
      measureCategoryId: body.measureCategoryId,
      measureDescription: body.measureDescription,
      measurementUnitId: body.measurementUnitId,
      targetValue: body.targetValue === undefined ? undefined : parseDecimal(body.targetValue, 'targetValue'),
      thresholdValue: body.thresholdValue === undefined ? undefined : parseDecimal(body.thresholdValue, 'thresholdValue'),
      higherIsBetter: directionValue(body.higherIsBetter),
      formula: body.formula,
      measurementSource: body.measurementSource,
      measurementFrequencyId: body.measurementFrequencyId,
      reportingPeriod: body.reportingPeriod,
      sortOrder: body.sortOrder == null ? undefined : Math.trunc(body.sortOrder),
    }),
  }
}

export const DUPLICATE_MEASURE = 'A measure with this name already exists on this version.'

/** Archive a measure on an editable version (history row, approvals reset). */
export async function archiveMeasure(versionId: number, measureId: number, reason: string | null | undefined, actor: AuthUser) {
  const lookups = await getLookupIds()
  await withTransaction(async ({ conn, tx }) => {
    const version = await lockEditableVersion(conn, versionId, actor, lookups)
    const { archived } = await lockMeasure(conn, versionId, measureId)
    if (archived) throw new HttpError(409, 'Measure is already archived.')
    await tx.update(agreementMeasure)
      .set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: reason ?? null, updatedAt: sql`UTC_TIMESTAMP()` })
      .where(eq(agreementMeasure.agreementMeasureId, measureId))
    await writeMeasureHistory(tx, measureId, 'ARCHIVE', await selectMeasureRow(tx, measureId), actor.userAccountId)
    await resetApprovalsAfterEdit(conn, version, lookups, actor.userAccountId)
  })
  return { agreementMeasureId: measureId }
}
