// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import { writeAudit } from '../audit'
import type { AuthUser } from '../auth/guard'
import { onDuplicate, retryOnDuplicate, withTransaction, type TxContext } from '../db/pool'
import { HttpError } from '../lib/errors'
import { camelizeRow } from '../lib/util'
import { pickUniqueCode, toSlug } from '../lib/validation'

// ── Master data registry (raw-SQL archive / restore / code generation) ──────

export const MASTER = {
  clients: { table: 'client', idColumn: 'client_id', entityType: 'client' },
  clientAreas: { table: 'client_area', idColumn: 'client_area_id', entityType: 'client_area' },
  businessUnits: { table: 'business_unit', idColumn: 'bu_id', entityType: 'business_unit' },
  teams: { table: 'internal_team', idColumn: 'internal_team_id', entityType: 'internal_team' },
  suppliers: { table: 'supplier', idColumn: 'supplier_id', entityType: 'supplier' },
  serviceCategories: { table: 'service_category', idColumn: 'service_category_id', entityType: 'service_category' },
  services: { table: 'service', idColumn: 'service_id', entityType: 'service' },
  users: { table: 'user_account', idColumn: 'user_account_id', entityType: 'user_account' },
  measureCategories: { table: 'measure_category', idColumn: 'measure_category_id', entityType: 'measure_category' },
  measurementUnits: { table: 'measurement_unit', idColumn: 'measurement_unit_id', entityType: 'measurement_unit' },
  measurementFrequencies: { table: 'measurement_frequency', idColumn: 'measurement_frequency_id', entityType: 'measurement_frequency' },
} as const

export type MasterKind = keyof typeof MASTER

/** Lock and return a master-data row (camelCased) or throw 404. */
export async function lockMasterRow(conn: PoolConnection, kind: MasterKind, id: number) {
  const meta = MASTER[kind]
  const [rows] = await conn.execute<RowDataPacket[]>(`SELECT * FROM ${meta.table} WHERE ${meta.idColumn} = ? FOR UPDATE`, [id])
  if (!rows[0]) throw new HttpError(404, 'Not found.')
  return { raw: rows[0], row: camelizeRow(rows[0]) }
}

/** Lock a master row for an edit: 404 when missing, 409 when archived. */
export async function lockEditableMasterRow(conn: PoolConnection, kind: MasterKind, id: number) {
  const locked = await lockMasterRow(conn, kind, id)
  if (locked.raw.archived_at_UTC !== null) throw new HttpError(409, 'Record is archived; restore it first.')
  return locked
}

/**
 * Lock the set of active administrators and return their ids. Any change that
 * may remove an administrator locks this set FIRST, before its own user row:
 * with one lock order, two admins archiving or demoting each other queue up
 * (the second then sees it would leave no admin and gets 409) instead of
 * deadlocking.
 */
export async function lockActiveAdminIds(conn: PoolConnection): Promise<Set<number>> {
  const [admins] = await conn.execute<RowDataPacket[]>(
    'SELECT user_account_id FROM user_account WHERE is_admin = 1 AND archived_at_UTC IS NULL ORDER BY user_account_id FOR UPDATE',
  )
  return new Set(admins.map((row) => Number(row.user_account_id)))
}

/** 409 when removing userAccountId would leave no active administrator. */
export function assertOtherActiveAdmin(activeAdminIds: ReadonlySet<number>, userAccountId: number) {
  const others = [...activeAdminIds].filter((id) => id !== userAccountId)
  if (others.length === 0) {
    throw new HttpError(409, 'At least one active administrator must remain.')
  }
}

export async function archiveMasterRow(kind: MasterKind, id: number, reason: string | null | undefined, actor: AuthUser) {
  const meta = MASTER[kind]
  await withTransaction(async ({ conn, tx }) => {
    // Users: admin set first, then the row (see lockActiveAdminIds).
    const activeAdminIds = kind === 'users' ? await lockActiveAdminIds(conn) : null
    const { raw, row } = await lockMasterRow(conn, kind, id)
    if (raw.archived_at_UTC !== null) throw new HttpError(409, 'Record is already archived.')
    if (activeAdminIds && Number(raw.is_admin) === 1) assertOtherActiveAdmin(activeAdminIds, id)
    await conn.execute(
      `UPDATE ${meta.table} SET archived_at_UTC = UTC_TIMESTAMP(), archived_reason = ? WHERE ${meta.idColumn} = ?`,
      [reason ?? null, id],
    )
    await writeAudit(tx, meta.entityType, id, 'ARCHIVE', actor.userAccountId, row, { reason: reason ?? null })
  })
  return { ok: true }
}

/**
 * Shared restore flow: 404 when the row is missing, 409 when it is not
 * archived, 409 when un-archiving would collide with an active row holding
 * the same unique code/name (the *_active generated-column unique index).
 */
export async function restoreMasterRow(kind: MasterKind, id: number, actor: AuthUser) {
  const meta = MASTER[kind]
  await withTransaction(async ({ conn, tx }) => {
    const { raw, row } = await lockMasterRow(conn, kind, id)
    if (raw.archived_at_UTC === null) throw new HttpError(409, 'Record is not archived.')
    await onDuplicate(
      () => conn.execute(`UPDATE ${meta.table} SET archived_at_UTC = NULL, archived_reason = NULL WHERE ${meta.idColumn} = ?`, [id]),
      'Cannot restore: an active record with the same unique code/name already exists.',
    )
    await writeAudit(tx, meta.entityType, id, 'RESTORE', actor.userAccountId, row, null)
  })
  return { ok: true }
}

export const CODE_TARGETS = {
  client: { table: 'client', idColumn: 'client_id', codeColumn: 'client_code', maxLength: 100, fallback: 'client' },
  businessUnit: { table: 'business_unit', idColumn: 'bu_id', codeColumn: 'bu_code', maxLength: 50, fallback: 'bu' },
  supplier: { table: 'supplier', idColumn: 'supplier_id', codeColumn: 'supplier_code', maxLength: 100, fallback: 'supplier' },
} as const

/**
 * Generate a unique slug code from a name (`name`, `name-2`, …) that fits its
 * column. Races are caught by the unique index and retried by the caller.
 */
export async function generateCode(conn: PoolConnection, target: keyof typeof CODE_TARGETS, name: string, excludeId?: number) {
  const meta = CODE_TARGETS[target]
  const base = toSlug(name, meta.maxLength) || `${meta.fallback}-${Date.now()}`
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT ${meta.idColumn} AS id, ${meta.codeColumn} AS code FROM ${meta.table}
      WHERE archived_at_UTC IS NULL AND (${meta.codeColumn} = ? OR ${meta.codeColumn} LIKE ?)`,
    [base, `${base}-%`],
  )
  const used = new Set(rows.filter((row) => excludeId === undefined || Number(row.id) !== excludeId).map((row) => String(row.code)))
  return pickUniqueCode(base, used)
}

/** A master-data write: one transaction, retried on a unique-key race. */
export function masterWrite<T>(fn: (ctx: TxContext) => Promise<T>) {
  return retryOnDuplicate(() => withTransaction(fn))
}
