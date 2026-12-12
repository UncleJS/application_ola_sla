// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { writeAudit, writeAuditMany } from '../audit'
import type { AuthUser } from '../auth/guard'
import { requireUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { onDuplicate, queryRows, withTransaction, type Executor } from '../db/pool'
import { assertCanMutateAgreement, lockVersion } from '../domain/locking'
import {
  checkImport,
  checkResult,
  higherIsBetter,
  IMPORT_MAX_LENGTH,
  importProblemSummary,
  monthRange,
  periodsOverlap,
  resultStatus,
  summariseCompliance,
  type ComplianceRow,
  type ExistingPeriod,
  type ImportMeasure,
  type ImportReport,
  type MeasureTarget,
  type ResultStatus,
} from '../domain/measureResults'
import { wasApproved } from '../domain/versionApproval'
import type { BaseApp } from '../http/app'
import { ArchiveBody, OptStr } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { parseId } from '../lib/validation'

/*
 * Results can be recorded only against a measure whose version has been
 * approved (wasApproved): a draft's targets can still change, which would make
 * the stored MET / AT_RISK / BREACHED status wrong. A version retired without
 * ever being approved does not qualify.
 */
const NOT_RECORDABLE = 'Results can only be recorded against measures of approved versions (APPROVED, ACTIVE, SUPERSEDED, or RETIRED after approval).'
const OVERLAP = 'A recorded result already covers part of this period, on this measure or on the measure of the same name on another version. Archive it first to replace it.'
/** Breaches listed on the dashboard. */
const BREACH_LIST_LIMIT = 50
const COMPLIANCE_MONTHS_DEFAULT = 12
const COMPLIANCE_MONTHS_MAX = 36

type MeasureContext = MeasureTarget & {
  agreementMeasureId: number
  agreementVersionId: number
  agreementId: number
  measureName: string
  archived: boolean
}

const toMeasure = (row: RowDataPacket): MeasureContext => ({
  agreementMeasureId: Number(row.agreement_measure_id),
  agreementVersionId: Number(row.agreement_version_id),
  agreementId: Number(row.agreement_id),
  measureName: String(row.measure_name),
  targetValue: row.target_value == null ? null : String(row.target_value),
  thresholdValue: row.threshold_value == null ? null : String(row.threshold_value),
  higherIsBetter: row.higher_is_better == null ? null : Number(row.higher_is_better),
  archived: row.archived_at_UTC != null,
})

const MEASURE_SELECT = `SELECT m.agreement_measure_id, m.agreement_version_id, v.agreement_id, m.measure_name,
       m.target_value, m.threshold_value, m.higher_is_better, m.archived_at_UTC
  FROM agreement_measure m
  INNER JOIN agreement_version v ON v.agreement_version_id = m.agreement_version_id`

async function utcToday(conn: PoolConnection) {
  const [rows] = await conn.execute<RowDataPacket[]>(`SELECT DATE_FORMAT(UTC_DATE(), '%Y-%m-%d') AS today`)
  return String(rows[0].today)
}

/**
 * Lock a version for recording results (agreement first, then version), check
 * the caller may change the agreement and that results can be recorded on it.
 */
async function lockRecordableVersion(conn: PoolConnection, versionId: number, actor: AuthUser) {
  const lookups = await getLookupIds()
  const locked = await lockVersion(conn, versionId, lookups)
  assertCanMutateAgreement(actor, locked.agreementRow)
  if (!wasApproved(locked.version.statusCode, locked.version.approvalDate)) throw new HttpError(409, NOT_RECORDABLE)
  return locked.version
}

/** Lock a measure (and its version and agreement) for a change to its results. */
async function lockMeasureForResults(conn: PoolConnection, measureId: number, actor: AuthUser) {
  const [probe] = await conn.execute<RowDataPacket[]>('SELECT agreement_version_id FROM agreement_measure WHERE agreement_measure_id = ?', [measureId])
  if (!probe[0]) throw new HttpError(404, 'Measure not found.')
  await lockRecordableVersion(conn, Number(probe[0].agreement_version_id), actor)
  const [rows] = await conn.execute<RowDataPacket[]>(`${MEASURE_SELECT} WHERE m.agreement_measure_id = ? FOR UPDATE`, [measureId])
  const measure = toMeasure(rows[0])
  if (measure.archived) throw new HttpError(409, 'The measure is archived.')
  return measure
}

/** Active results of the given measures, by measure id. */
/**
 * Active periods that block new results for the given measures: the measure's own results,
 * and those of measures with the same name (case-insensitive) on the agreement's other
 * versions, so one KPI period is never counted twice across versions. Archived measures do
 * not count. Callers hold the agreement lock, which serialises all of this.
 *
 * A locking read on purpose: a plain read would use the transaction's snapshot from before
 * the lock was granted, missing rows a concurrent writer committed meanwhile (the loser would
 * then fail on the unique key instead of seeing the overlap).
 */
async function activePeriods(conn: PoolConnection, measureIds: number[], exceptResultId?: number) {
  const byMeasure = new Map<number, ExistingPeriod[]>(measureIds.map((id) => [id, []]))
  if (measureIds.length === 0) return byMeasure
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT req.agreement_measure_id AS for_measure_id,
            IF(om.agreement_measure_id = req.agreement_measure_id, NULL, ov.version_number) AS version_number,
            DATE_FORMAT(r.period_start_UTC, '%Y-%m-%d') AS period_start, DATE_FORMAT(r.period_end_UTC, '%Y-%m-%d') AS period_end
       FROM agreement_measure req
       JOIN agreement_version rv ON rv.agreement_version_id = req.agreement_version_id
       JOIN agreement_version ov ON ov.agreement_id = rv.agreement_id
       JOIN agreement_measure om ON om.agreement_version_id = ov.agreement_version_id
            AND LOWER(TRIM(om.measure_name)) = LOWER(TRIM(req.measure_name))
            AND (om.archived_at_UTC IS NULL OR om.agreement_measure_id = req.agreement_measure_id)
       JOIN agreement_measure_result r ON r.agreement_measure_id = om.agreement_measure_id
      WHERE req.agreement_measure_id IN (?) AND r.archived_at_UTC IS NULL AND r.agreement_measure_result_id <> ?
      LOCK IN SHARE MODE`,
    [measureIds, exceptResultId ?? 0],
  )
  for (const row of rows) {
    byMeasure.get(Number(row.for_measure_id))?.push({
      periodStart: row.period_start,
      periodEnd: row.period_end,
      versionNumber: row.version_number == null ? null : Number(row.version_number),
    })
  }
  return byMeasure
}

/** A DATETIME from the driver as ISO 8601 UTC ("2026-12-07T10:00:00Z"). */
const isoUtc = (value: Date | string) => (value instanceof Date ? value : new Date(`${value}Z`)).toISOString().replace(/\.\d{3}Z$/, 'Z')

const RESULT_SELECT = `SELECT r.agreement_measure_result_id, r.agreement_measure_id,
       DATE_FORMAT(r.period_start_UTC, '%Y-%m-%d') AS period_start, DATE_FORMAT(r.period_end_UTC, '%Y-%m-%d') AS period_end,
       r.actual_value, r.status_code, r.notes, r.recorded_by_user_id, u.full_name AS recorded_by_name,
       DATE_FORMAT(r.created_at_UTC, '%Y-%m-%dT%H:%i:%sZ') AS created_at,
       DATE_FORMAT(r.archived_at_UTC, '%Y-%m-%dT%H:%i:%sZ') AS archived_at, r.archived_reason
  FROM agreement_measure_result r
  LEFT JOIN user_account u ON u.user_account_id = r.recorded_by_user_id`

const toResult = (row: RowDataPacket) => ({
  agreementMeasureResultId: Number(row.agreement_measure_result_id),
  agreementMeasureId: Number(row.agreement_measure_id),
  periodStart: String(row.period_start),
  periodEnd: String(row.period_end),
  actualValue: String(row.actual_value),
  statusCode: String(row.status_code) as ResultStatus,
  notes: row.notes ?? null,
  recordedByUserId: Number(row.recorded_by_user_id),
  recordedByName: row.recorded_by_name ?? null,
  createdAt: String(row.created_at),
  archivedAt: row.archived_at ?? null,
  archivedReason: row.archived_reason ?? null,
})

/** A measure's results (newest period first) and what judging them uses. */
async function getMeasureResults(measureId: number, includeArchived: boolean) {
  const [measureRow] = await queryRows(
    `SELECT m.agreement_measure_id, m.agreement_version_id, v.agreement_id, v.version_number, m.measure_name,
            m.target_value, m.threshold_value, m.higher_is_better, m.archived_at_UTC,
            st.status_code AS version_status_code, v.approval_date_UTC AS version_approval_date, a.archived_at_UTC AS agreement_archived_at,
            mu.unit_symbol, mu.unit_name
       FROM agreement_measure m
       INNER JOIN agreement_version v ON v.agreement_version_id = m.agreement_version_id
       INNER JOIN agreement_status st ON st.agreement_status_id = v.agreement_status_id
       INNER JOIN agreement a ON a.agreement_id = v.agreement_id
       LEFT JOIN measurement_unit mu ON mu.measurement_unit_id = m.measurement_unit_id
      WHERE m.agreement_measure_id = ?`,
    [measureId],
  )
  if (!measureRow) throw new HttpError(404, 'Measure not found.')
  const measure = toMeasure(measureRow)
  const versionStatusCode = String(measureRow.version_status_code)
  const rows = await queryRows(
    `${RESULT_SELECT} WHERE r.agreement_measure_id = ?${includeArchived ? '' : ' AND r.archived_at_UTC IS NULL'}
      ORDER BY r.period_start_UTC DESC, r.agreement_measure_result_id DESC`,
    [measureId],
  )
  const { archived, ...rest } = measure
  return {
    measure: {
      ...rest,
      versionNumber: Number(measureRow.version_number),
      versionStatusCode,
      unitSymbol: measureRow.unit_symbol ?? null,
      unitName: measureRow.unit_name ?? null,
      archivedAt: archived ? isoUtc(measureRow.archived_at_UTC) : null,
      effectiveHigherIsBetter: higherIsBetter(measure),
      /** Whether results can be recorded at all (the server still checks permissions). */
      canRecord: !archived && measureRow.agreement_archived_at == null && wasApproved(versionStatusCode, measureRow.version_approval_date),
    },
    items: rows.map(toResult),
  }
}

/** Insert checked rows in chunks; returns how many were written. */
async function insertResults(conn: PoolConnection, rows: { agreementMeasureId: number; periodStart: string; periodEnd: string; actualValue: string; statusCode: string; notes: string | null }[], userId: number) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500)
    await conn.query(
      `INSERT INTO agreement_measure_result
         (agreement_measure_id, period_start_UTC, period_end_UTC, actual_value, status_code, notes, recorded_by_user_id, created_at_UTC)
       VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())').join(', ')}`,
      chunk.flatMap((r) => [r.agreementMeasureId, r.periodStart, r.periodEnd, r.actualValue, r.statusCode, r.notes, userId]),
    )
  }
}

/** Writes a checked import (nothing when it has problems or is a dry run), with one CREATE audit row per result. */
async function applyImport(conn: PoolConnection, tx: Executor, report: ImportReport, dryRun: boolean, userId: number) {
  if (dryRun) return 0
  if (!report.valid) throw new HttpError(422, importProblemSummary(report))
  await onDuplicate(
    () => insertResults(conn, report.rows.map((r) => ({
      agreementMeasureId: r.agreementMeasureId!,
      periodStart: r.periodStart!,
      periodEnd: r.periodEnd!,
      actualValue: r.actualValue!,
      statusCode: r.statusCode!,
      notes: r.notes,
    })), userId),
    OVERLAP,
  )
  // Active results are unique per measure and period, so the new rows are found by that key.
  const measureIds = [...new Set(report.rows.map((r) => r.agreementMeasureId!))]
  const [stored] = await conn.query<RowDataPacket[]>(
    `SELECT agreement_measure_result_id, agreement_measure_id,
            DATE_FORMAT(period_start_UTC, '%Y-%m-%d') AS period_start, DATE_FORMAT(period_end_UTC, '%Y-%m-%d') AS period_end
       FROM agreement_measure_result WHERE agreement_measure_id IN (?) AND archived_at_UTC IS NULL`,
    [measureIds],
  )
  const idByKey = new Map(stored.map((row) => [`${row.agreement_measure_id}|${row.period_start}|${row.period_end}`, Number(row.agreement_measure_result_id)]))
  await writeAuditMany(tx, report.rows.map((r) => ({
    entityType: 'agreement_measure_result',
    entityId: idByKey.get(`${r.agreementMeasureId}|${r.periodStart}|${r.periodEnd}`)!,
    actionType: 'CREATE',
    oldData: null,
    newData: { agreementMeasureId: r.agreementMeasureId, periodStart: r.periodStart, periodEnd: r.periodEnd, actualValue: r.actualValue, notes: r.notes, statusCode: r.statusCode, imported: true },
  })), userId)
  return report.rows.length
}

const auditRows = (report: ImportReport) =>
  report.rows.map((r) => ({ agreementMeasureId: r.agreementMeasureId, periodStart: r.periodStart, periodEnd: r.periodEnd, actualValue: r.actualValue, statusCode: r.statusCode }))

const ImportBody = t.Object({
  csv: t.String({ maxLength: IMPORT_MAX_LENGTH }),
  /** true: check and return the preview, write nothing. */
  dryRun: t.Optional(t.Boolean()),
})

export const measureResultRoutes = (app: BaseApp) =>
  app
  // ── Measure results (KPI actuals) ─────────────────────────────────────────
  .get(
    '/measures/:measureId/results',
    ({ params, query }) => getMeasureResults(parseId(params.measureId), query.includeArchived === 'true'),
    { query: t.Object({ includeArchived: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])) }) },
  )
  .post(
    '/measures/:measureId/results',
    async ({ params, body, authUser, set }) => {
      const actor = requireUser(authUser)
      const measureId = parseId(params.measureId)
      const resultId = await withTransaction(async ({ conn, tx }) => {
        const measure = await lockMeasureForResults(conn, measureId, actor)
        const checked = checkResult(body, await utcToday(conn))
        if ('problems' in checked) throw new HttpError(422, checked.problems.join(' '))
        const value = checked.value
        const existing = (await activePeriods(conn, [measureId])).get(measureId) ?? []
        if (existing.some((p) => periodsOverlap(p, value))) throw new HttpError(409, OVERLAP)
        const statusCode = resultStatus(value.actualValue, measure)
        const [inserted] = await onDuplicate(() => conn.execute<ResultSetHeader>(
          `INSERT INTO agreement_measure_result
             (agreement_measure_id, period_start_UTC, period_end_UTC, actual_value, status_code, notes, recorded_by_user_id, created_at_UTC)
           VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
          [measureId, value.periodStart, value.periodEnd, value.actualValue, statusCode, value.notes, actor.userAccountId],
        ), OVERLAP)
        await writeAudit(tx, 'agreement_measure_result', inserted.insertId, 'CREATE', actor.userAccountId, null, { agreementMeasureId: measureId, ...value, statusCode })
        return inserted.insertId
      })
      set.status = 201
      return { agreementMeasureResultId: resultId, ...(await getMeasureResults(measureId, false)) }
    },
    {
      body: t.Object({
        periodStart: t.String({ maxLength: 10 }),
        periodEnd: t.String({ maxLength: 10 }),
        actualValue: t.Union([t.String({ maxLength: 40 }), t.Number()]),
        notes: OptStr(1000),
      }),
    },
  )
  .post(
    '/measures/:measureId/results/:resultId/archive',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const measureId = parseId(params.measureId)
      const resultId = parseId(params.resultId)
      await withTransaction(async ({ conn, tx }) => {
        await lockMeasureForResults(conn, measureId, actor)
        const [rows] = await conn.execute<RowDataPacket[]>(
          `${RESULT_SELECT} WHERE r.agreement_measure_result_id = ? AND r.agreement_measure_id = ? FOR UPDATE`,
          [resultId, measureId],
        )
        if (!rows[0]) throw new HttpError(404, 'Result not found on this measure.')
        if (rows[0].archived_at) throw new HttpError(409, 'The result is already archived.')
        const reason = body?.reason?.trim() || null
        await conn.execute(
          'UPDATE agreement_measure_result SET archived_at_UTC = UTC_TIMESTAMP(), archived_reason = ? WHERE agreement_measure_result_id = ?',
          [reason, resultId],
        )
        await writeAudit(tx, 'agreement_measure_result', resultId, 'ARCHIVE', actor.userAccountId, toResult(rows[0]), { archivedReason: reason })
      })
      return getMeasureResults(measureId, true)
    },
    { body: ArchiveBody },
  )
  .post('/measures/:measureId/results/:resultId/restore', async ({ params, authUser }) => {
    const actor = requireUser(authUser)
    const measureId = parseId(params.measureId)
    const resultId = parseId(params.resultId)
    await withTransaction(async ({ conn, tx }) => {
      await lockMeasureForResults(conn, measureId, actor)
      const [rows] = await conn.execute<RowDataPacket[]>(
        `${RESULT_SELECT} WHERE r.agreement_measure_result_id = ? AND r.agreement_measure_id = ? FOR UPDATE`,
        [resultId, measureId],
      )
      if (!rows[0]) throw new HttpError(404, 'Result not found on this measure.')
      if (!rows[0].archived_at) throw new HttpError(409, 'The result is not archived.')
      const result = toResult(rows[0])
      const existing = (await activePeriods(conn, [measureId], resultId)).get(measureId) ?? []
      if (existing.some((p) => periodsOverlap(p, result))) {
        throw new HttpError(409, 'Cannot restore: an active result already covers part of this period.')
      }
      await onDuplicate(
        () => conn.execute('UPDATE agreement_measure_result SET archived_at_UTC = NULL, archived_reason = NULL WHERE agreement_measure_result_id = ?', [resultId]),
        'Cannot restore: an active result already covers this period.',
      )
      await writeAudit(tx, 'agreement_measure_result', resultId, 'RESTORE', actor.userAccountId, { archivedAt: result.archivedAt, archivedReason: result.archivedReason }, null)
    })
    return getMeasureResults(measureId, true)
  })
  // CSV import for one measure: period_start, period_end, actual_value[, notes].
  // Every row is checked first; nothing is written unless all rows are valid.
  .post(
    '/measures/:measureId/results/import',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const measureId = parseId(params.measureId)
      const dryRun = body.dryRun === true
      return withTransaction(async ({ conn, tx }) => {
        const measure = await lockMeasureForResults(conn, measureId, actor)
        const existing = (await activePeriods(conn, [measureId])).get(measureId) ?? []
        const single: ImportMeasure = { ...measure, existing }
        const report = checkImport(body.csv, { single, today: await utcToday(conn) })
        const imported = await applyImport(conn, tx, report, dryRun, actor.userAccountId)
        if (imported > 0) {
          await writeAudit(tx, 'agreement_measure', measureId, 'RESULTS_IMPORT', actor.userAccountId, null, { count: imported, rows: auditRows(report) })
        }
        return { dryRun, imported, ...report }
      })
    },
    { body: ImportBody },
  )
  // CSV import for a whole version: measure_name, period_start, period_end, actual_value[, notes].
  .post(
    '/agreement-versions/:agreementVersionId/results/import',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const dryRun = body.dryRun === true
      return withTransaction(async ({ conn, tx }) => {
        await lockRecordableVersion(conn, versionId, actor)
        const [rows] = await conn.execute<RowDataPacket[]>(
          `${MEASURE_SELECT} WHERE m.agreement_version_id = ? AND m.archived_at_UTC IS NULL FOR UPDATE`,
          [versionId],
        )
        const measures = rows.map(toMeasure)
        const periods = await activePeriods(conn, measures.map((m) => m.agreementMeasureId))
        const report = checkImport(body.csv, {
          measures: measures.map((m) => ({ ...m, existing: periods.get(m.agreementMeasureId) ?? [] })),
          today: await utcToday(conn),
        })
        const imported = await applyImport(conn, tx, report, dryRun, actor.userAccountId)
        if (imported > 0) {
          await writeAudit(tx, 'agreement_version', versionId, 'RESULTS_IMPORT', actor.userAccountId, null, { count: imported, rows: auditRows(report) })
        }
        return { dryRun, imported, ...report }
      })
    },
    { body: ImportBody },
  )
  // ── Compliance dashboard ──────────────────────────────────────────────────
  // Results whose period ends in the last `months` calendar months (this one
  // included), on agreements and measures that are not archived.
  .get(
    '/dashboard/compliance',
    async ({ query }) => {
      const months = query.months == null ? COMPLIANCE_MONTHS_DEFAULT : Number(query.months)
      if (!Number.isInteger(months) || months < 1 || months > COMPLIANCE_MONTHS_MAX) {
        throw new HttpError(422, `months must be a whole number from 1 to ${COMPLIANCE_MONTHS_MAX}.`)
      }
      const today = new Date().toISOString().slice(0, 10)
      const range = monthRange(today, months)
      const from = `${range[0]}-01`
      // Results ending up to the last day of the current month.
      const lastMonth = `${range[range.length - 1]}-01`
      // A version retired without approval never counts (results recorded on one
      // before recording required an approval date stay readable but are ignored here).
      const where = `r.archived_at_UTC IS NULL AND m.archived_at_UTC IS NULL AND a.archived_at_UTC IS NULL
        AND (st.status_code <> 'RETIRED' OR v.approval_date_UTC IS NOT NULL)
        AND r.period_end_UTC >= ? AND r.period_end_UTC <= LAST_DAY(?)`
      const joins = `FROM agreement_measure_result r
        INNER JOIN agreement_measure m ON m.agreement_measure_id = r.agreement_measure_id
        INNER JOIN agreement_version v ON v.agreement_version_id = m.agreement_version_id
        INNER JOIN agreement_status st ON st.agreement_status_id = v.agreement_status_id
        INNER JOIN agreement a ON a.agreement_id = v.agreement_id
        LEFT JOIN internal_team it ON it.internal_team_id = a.owning_team_id`
      const [rows, breaches] = await Promise.all([
        queryRows(
          `SELECT a.agreement_id, a.agreement_code, a.agreement_title, a.owning_team_id, it.team_name,
                  DATE_FORMAT(r.period_end_UTC, '%Y-%m-%d') AS period_end, r.status_code
             ${joins} WHERE ${where}`,
          [from, lastMonth],
        ),
        queryRows(
          `SELECT r.agreement_measure_result_id, r.agreement_measure_id, m.measure_name, a.agreement_id, a.agreement_code, a.agreement_title,
                  v.agreement_version_id, v.version_number, it.team_name AS owning_team_name,
                  DATE_FORMAT(r.period_start_UTC, '%Y-%m-%d') AS period_start, DATE_FORMAT(r.period_end_UTC, '%Y-%m-%d') AS period_end,
                  r.actual_value, m.target_value, m.threshold_value, mu.unit_symbol
             ${joins}
             LEFT JOIN measurement_unit mu ON mu.measurement_unit_id = m.measurement_unit_id
            WHERE ${where} AND r.status_code = 'BREACHED'
            ORDER BY r.period_end_UTC DESC, r.agreement_measure_result_id DESC
            LIMIT ${BREACH_LIST_LIMIT}`,
          [from, lastMonth],
        ),
      ])
      const complianceRows: ComplianceRow[] = rows.map((row) => ({
        agreementId: Number(row.agreement_id),
        agreementCode: String(row.agreement_code),
        agreementTitle: String(row.agreement_title),
        owningTeamId: row.owning_team_id == null ? null : Number(row.owning_team_id),
        owningTeamName: row.team_name ?? null,
        periodEnd: String(row.period_end),
        statusCode: row.status_code as ResultStatus,
      }))
      return {
        from,
        ...summariseCompliance(complianceRows, range),
        breaches: breaches.map((row) => ({
          agreementMeasureResultId: Number(row.agreement_measure_result_id),
          agreementMeasureId: Number(row.agreement_measure_id),
          measureName: String(row.measure_name),
          agreementId: Number(row.agreement_id),
          agreementCode: String(row.agreement_code),
          agreementTitle: String(row.agreement_title),
          agreementVersionId: Number(row.agreement_version_id),
          versionNumber: Number(row.version_number),
          owningTeamName: row.owning_team_name ?? null,
          periodStart: String(row.period_start),
          periodEnd: String(row.period_end),
          actualValue: String(row.actual_value),
          targetValue: row.target_value == null ? null : String(row.target_value),
          thresholdValue: row.threshold_value == null ? null : String(row.threshold_value),
          unitSymbol: row.unit_symbol ?? null,
        })),
      }
    },
    { query: t.Object({ months: t.Optional(t.String({ pattern: '^[0-9]{1,3}$' })) }) },
  )
