// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { writeAudit } from '../audit'
import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { eq } from 'drizzle-orm'
import { agreement } from '@application-ola-sla/db'
import { db, withTransaction } from '../db/pool'
import { assertCanMutateAgreement, lockAgreement } from '../domain/locking'
import { getActiveReviewSchedule, getAgreementDetail, getReviewSchedules } from '../domain/readModels'
import {
  COMPLETE_WINDOW_DAYS,
  daysBetween,
  nextReviewAfterCompletion,
  REVIEW_DATE_MAX,
  reviewDateProblem,
  reviewFrequencyProblem,
} from '../domain/reviewSchedule'
import { OptId, OptStr } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { parseId } from '../lib/validation'

type ScheduleRow = {
  scheduleId: number
  reviewFrequencyMonths: number
  nextReviewDate: string
  reviewOwnerTeamId: number | null
  lastReviewedDate: string | null
  reviewAnchorDay: number | null
}

/** The agreement's active schedule, locked for update (the agreement row must already be locked). */
async function lockActiveSchedule(conn: PoolConnection, agreementId: number): Promise<ScheduleRow | null> {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT agreement_review_schedule_id, review_frequency_months,
            DATE_FORMAT(next_review_date_UTC, '%Y-%m-%d') AS next_review_date,
            review_owner_team_id,
            DATE_FORMAT(last_reviewed_date_UTC, '%Y-%m-%d') AS last_reviewed_date,
            review_anchor_day
       FROM agreement_review_schedule
      WHERE agreement_id = ? AND is_active = 1
      FOR UPDATE`,
    [agreementId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    scheduleId: Number(row.agreement_review_schedule_id),
    reviewFrequencyMonths: Number(row.review_frequency_months),
    nextReviewDate: row.next_review_date,
    reviewOwnerTeamId: row.review_owner_team_id == null ? null : Number(row.review_owner_team_id),
    lastReviewedDate: row.last_reviewed_date ?? null,
    reviewAnchorDay: row.review_anchor_day == null ? null : Number(row.review_anchor_day),
  }
}

function auditView(row: ScheduleRow | null) {
  if (!row) return null
  const { scheduleId, ...rest } = row
  return { agreementReviewScheduleId: scheduleId, ...rest }
}

/** A new owner team must exist and not be archived; an unchanged one is kept as it is. */
async function assertUsableTeam(conn: PoolConnection, teamId: number) {
  const [rows] = await conn.execute<RowDataPacket[]>('SELECT archived_at_UTC FROM internal_team WHERE internal_team_id = ?', [teamId])
  if (!rows[0]) throw new HttpError(422, 'The review owner team does not exist.')
  if (rows[0].archived_at_UTC) throw new HttpError(422, 'The review owner team is archived.')
}

export const reviewScheduleRoutes = (app: BaseApp) =>
  app
  // ── Review schedule (one active schedule per agreement) ──────────────────
  .get('/agreements/:agreementId/review-schedule', async ({ params }) => {
    const agreementId = parseId(params.agreementId)
    const [exists] = await db.select({ id: agreement.agreementId }).from(agreement).where(eq(agreement.agreementId, agreementId))
    if (!exists) throw new HttpError(404, 'Agreement not found.')
    return { schedule: getActiveReviewSchedule(await getReviewSchedules(agreementId)) }
  })
  .put(
    '/agreements/:agreementId/review-schedule',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const agreementId = parseId(params.agreementId)
      const frequencyProblem = reviewFrequencyProblem(body.reviewFrequencyMonths)
      if (frequencyProblem) throw new HttpError(422, frequencyProblem)
      const dateProblem = reviewDateProblem(body.nextReviewDate)
      if (dateProblem) throw new HttpError(422, dateProblem)
      const teamId = body.reviewOwnerTeamId ?? null

      await withTransaction(async ({ conn, tx }) => {
        const agreementRow = await lockAgreement(conn, agreementId)
        assertCanMutateAgreement(actor, agreementRow)
        const current = await lockActiveSchedule(conn, agreementId)
        if (teamId != null && teamId !== current?.reviewOwnerTeamId) await assertUsableTeam(conn, teamId)

        // The chosen date's day of month becomes the anchor for later reviews;
        // an unchanged date keeps its anchor (a clamped 02-28 stays on the 31st).
        const anchorDay = current && current.nextReviewDate === body.nextReviewDate && current.reviewAnchorDay != null
          ? current.reviewAnchorDay
          : Number(body.nextReviewDate.slice(8, 10))
        let scheduleId: number
        if (current) {
          scheduleId = current.scheduleId
          await conn.execute(
            `UPDATE agreement_review_schedule
                SET review_frequency_months = ?, next_review_date_UTC = ?, review_anchor_day = ?, review_owner_team_id = ?, updated_at_UTC = UTC_TIMESTAMP()
              WHERE agreement_review_schedule_id = ?`,
            [body.reviewFrequencyMonths, body.nextReviewDate, anchorDay, teamId, current.scheduleId],
          )
        } else {
          const [inserted] = await conn.execute<ResultSetHeader>(
            `INSERT INTO agreement_review_schedule
               (agreement_id, review_frequency_months, next_review_date_UTC, review_anchor_day, review_owner_team_id, is_active, created_at_UTC, updated_at_UTC)
             VALUES (?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
            [agreementId, body.reviewFrequencyMonths, body.nextReviewDate, anchorDay, teamId],
          )
          scheduleId = inserted.insertId
        }
        await writeAudit(tx, 'agreement', agreementId, 'REVIEW_SCHEDULE_SET', actor.userAccountId, auditView(current), {
          agreementReviewScheduleId: scheduleId,
          created: !current,
          reviewFrequencyMonths: body.reviewFrequencyMonths,
          nextReviewDate: body.nextReviewDate,
          reviewOwnerTeamId: teamId,
        })
      })
      return getAgreementDetail(agreementId)
    },
    {
      body: t.Object({
        reviewFrequencyMonths: t.Integer(),
        nextReviewDate: t.String({ maxLength: 10 }),
        reviewOwnerTeamId: OptId,
      }),
    },
  )
  // Removing a schedule deactivates it (kept as history); the dashboard falls
  // back to the review due date of the agreement's versions.
  .delete('/agreements/:agreementId/review-schedule', async ({ params, authUser }) => {
    const actor = requireUser(authUser)
    const agreementId = parseId(params.agreementId)
    await withTransaction(async ({ conn, tx }) => {
      const agreementRow = await lockAgreement(conn, agreementId)
      assertCanMutateAgreement(actor, agreementRow)
      const current = await lockActiveSchedule(conn, agreementId)
      if (!current) throw new HttpError(404, 'This agreement has no review schedule.')
      await conn.execute(
        'UPDATE agreement_review_schedule SET is_active = 0, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_review_schedule_id = ?',
        [current.scheduleId],
      )
      await writeAudit(tx, 'agreement', agreementId, 'REVIEW_SCHEDULE_REMOVE', actor.userAccountId, auditView(current), null)
    })
    return getAgreementDetail(agreementId)
  })
  // Record a completed review: today (UTC) becomes the last review date, and
  // the next review moves on by the frequency (see nextReviewAfterCompletion).
  // The client sends the next review date it showed: a stale page gets 409
  // instead of skipping a cycle. A review more than COMPLETE_WINDOW_DAYS away
  // cannot be recorded yet (edit the schedule instead).
  .post(
    '/agreements/:agreementId/review-schedule/complete',
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const agreementId = parseId(params.agreementId)
      await withTransaction(async ({ conn, tx }) => {
        const agreementRow = await lockAgreement(conn, agreementId)
        assertCanMutateAgreement(actor, agreementRow)
        const current = await lockActiveSchedule(conn, agreementId)
        if (!current) throw new HttpError(404, 'This agreement has no review schedule.')
        if (current.nextReviewDate !== body.expectedNextReviewDate) {
          throw new HttpError(409, 'The review schedule has changed since this page was loaded. Reload it and try again.')
        }
        const [todayRows] = await conn.execute<RowDataPacket[]>(`SELECT DATE_FORMAT(UTC_DATE(), '%Y-%m-%d') AS today`)
        const today = String(todayRows[0].today)
        // Guards against a double submit advancing the schedule twice.
        if (current.lastReviewedDate === today) throw new HttpError(409, 'A review was already recorded today.')
        if (daysBetween(today, current.nextReviewDate) > COMPLETE_WINDOW_DAYS) {
          throw new HttpError(409, `The next review is more than ${COMPLETE_WINDOW_DAYS} days away. Edit the schedule to change its date instead.`)
        }
        const anchorDay = current.reviewAnchorDay ?? Number(current.nextReviewDate.slice(8, 10))
        const { next, anchorDay: nextAnchor } = nextReviewAfterCompletion(current.nextReviewDate, today, current.reviewFrequencyMonths, anchorDay)
        if (next > REVIEW_DATE_MAX) throw new HttpError(422, `The next review date would be after ${REVIEW_DATE_MAX}.`)

        await conn.execute(
          `UPDATE agreement_review_schedule
              SET last_reviewed_date_UTC = ?, next_review_date_UTC = ?, review_anchor_day = ?, updated_at_UTC = UTC_TIMESTAMP()
            WHERE agreement_review_schedule_id = ?`,
          [today, next, nextAnchor, current.scheduleId],
        )
        await writeAudit(tx, 'agreement', agreementId, 'REVIEW_COMPLETED', actor.userAccountId, auditView(current), {
          ...auditView({ ...current, lastReviewedDate: today, nextReviewDate: next, reviewAnchorDay: nextAnchor }),
          notes: body.notes?.trim() || null,
        })
      })
      return getAgreementDetail(agreementId)
    },
    { body: t.Object({ expectedNextReviewDate: t.String({ maxLength: 10 }), notes: OptStr(1000) }) },
  )
