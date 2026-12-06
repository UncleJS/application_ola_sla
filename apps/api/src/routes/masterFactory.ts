// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { eq, isNull, sql } from 'drizzle-orm'
import type { MySqlColumn, MySqlTable } from 'drizzle-orm/mysql-core'
import type { RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import { writeAudit } from '../audit'
import { requireUser } from '../auth/guard'
import { db } from '../db/pool'
import {
  CODE_TARGETS,
  MASTER,
  archiveMasterRow,
  generateCode,
  lockEditableMasterRow,
  masterWrite,
  restoreMasterRow,
  type MasterKind,
} from '../domain/master'
import type { BaseApp } from '../http/app'
import { ArchiveBody } from '../http/schemas'
import { extractInsertId, keepIfOmitted } from '../lib/util'
import { parseId } from '../lib/validation'

/**
 * How a body field maps onto its column:
 * - `required`: always written from the body.
 * - `optional`: create writes `value ?? null`; update keeps the stored value
 *   when the field is omitted (keepIfOmitted) and clears it on explicit null.
 * - `requiredFk`: required on create; on update an omitted/null value keeps
 *   the stored foreign key.
 */
export type FieldRule = 'required' | 'optional' | 'requiredFk'

/**
 * Uniqueness rule for a generated code column:
 * - `slug`: derived from a name field (`name`, `name-2`, …); regenerated on
 *   update only when the name changed. Audited after the body fields.
 * - `sequence`: `PREFIX-0001` style, assigned on create only. Audited before
 *   the body fields.
 */
export type CodeRule =
  | { kind: 'slug'; target: keyof typeof CODE_TARGETS; nameField: string; codeField: string }
  | { kind: 'sequence'; prefix: string; table: string; column: string; codeField: string }

type BodySchema = ReturnType<typeof t.Object>

export type MasterResource = {
  /** URL segment under /master. */
  path: string
  /** Registry key used by lock/archive/restore. */
  kind: MasterKind
  /** Archive + restore only: create/update routes are registered elsewhere. */
  archiveOnly?: true
  table?: MySqlTable
  idColumn?: MySqlColumn
  archivedAtColumn?: MySqlColumn
  /** Response key for the new id on create, e.g. `clientId`. */
  idKey?: string
  /** Also register `GET /master/<path>` listing the active rows. */
  list?: boolean
  createBody?: BodySchema
  updateBody?: BodySchema
  createFields?: Record<string, FieldRule>
  /** Defaults to createFields. */
  updateFields?: Record<string, FieldRule>
  code?: CodeRule
}

type Body = Record<string, unknown>

async function nextSequenceCode(conn: PoolConnection, rule: Extract<CodeRule, { kind: 'sequence' }>) {
  const [rows] = await conn.query<RowDataPacket[]>(`SELECT ${rule.column} FROM ${rule.table} WHERE ${rule.column} REGEXP '^${rule.prefix}-[0-9]+$'`)
  const maxNum = rows.reduce((max, row) => Math.max(max, Number(String(row[rule.column]).slice(rule.prefix.length + 1)) || 0), 0)
  return `${rule.prefix}-${String(maxNum + 1).padStart(4, '0')}`
}

function createValues(fields: Record<string, FieldRule>, body: Body) {
  const values: Body = {}
  for (const [field, rule] of Object.entries(fields)) {
    values[field] = rule === 'optional' ? (body[field] ?? null) : body[field]
  }
  return values
}

function updateValues(fields: Record<string, FieldRule>, body: Body, old: Body) {
  const values: Body = {}
  for (const [field, rule] of Object.entries(fields)) {
    if (rule === 'required') values[field] = body[field]
    else if (rule === 'requiredFk') values[field] = body[field] ?? Number(old[field])
    else Object.assign(values, keepIfOmitted({ [field]: body[field] }))
  }
  return values
}

function requireConfig<T>(value: T | undefined, what: string, resource: MasterResource): T {
  if (value === undefined) throw new Error(`Master resource "${resource.path}" is missing ${what}.`)
  return value
}

/** `GET /master/<path>` (when `list`) and `POST /master/<path>`. */
export function registerMasterCreate(app: BaseApp, resource: MasterResource) {
  if (resource.archiveOnly) return app
  const table = requireConfig(resource.table, 'table', resource)
  const fields = requireConfig(resource.createFields, 'createFields', resource)
  const idKey = requireConfig(resource.idKey, 'idKey', resource)
  const { entityType } = MASTER[resource.kind]
  const code = resource.code

  if (resource.list) {
    const archivedAt = requireConfig(resource.archivedAtColumn, 'archivedAtColumn', resource)
    app.get(`/master/${resource.path}`, async () => ({ items: await db.select().from(table).where(isNull(archivedAt)) }))
  }

  app.post(
    `/master/${resource.path}`,
    async ({ body, authUser, set }) => {
      const actor = requireUser(authUser)
      const input = body as Body
      const id = await masterWrite(async ({ conn, tx }) => {
        let values = createValues(fields, input)
        let audit: unknown = input
        if (code?.kind === 'slug') {
          const generated = await generateCode(conn, code.target, String(input[code.nameField]))
          values = { ...values, [code.codeField]: generated }
          audit = { ...input, [code.codeField]: generated }
        } else if (code?.kind === 'sequence') {
          const generated = await nextSequenceCode(conn, code)
          values = { [code.codeField]: generated, ...values }
          audit = { [code.codeField]: generated, ...input }
        }
        const newId = extractInsertId(await tx.insert(table).values(values as never))
        await writeAudit(tx, entityType, newId, 'CREATE', actor.userAccountId, null, audit)
        return newId
      })
      set.status = 201
      return { [idKey]: id }
    },
    { body: requireConfig(resource.createBody, 'createBody', resource) },
  )
  return app
}

/** `PUT /master/<path>/:id`: omitted optional fields keep their stored value. */
export function registerMasterUpdate(app: BaseApp, resource: MasterResource) {
  if (resource.archiveOnly) return app
  const table = requireConfig(resource.table, 'table', resource)
  const idColumn = requireConfig(resource.idColumn, 'idColumn', resource)
  const fields = resource.updateFields ?? requireConfig(resource.createFields, 'createFields', resource)
  const { entityType } = MASTER[resource.kind]
  const code = resource.code

  app.put(
    `/master/${resource.path}/:id`,
    async ({ params, body, authUser }) => {
      const actor = requireUser(authUser)
      const id = parseId(params.id)
      const input = body as Body
      await masterWrite(async ({ conn, tx }) => {
        const { row: old } = await lockEditableMasterRow(conn, resource.kind, id)
        let values = updateValues(fields, input, old)
        let audit: unknown = input
        if (code?.kind === 'slug') {
          const name = String(input[code.nameField])
          const kept = old[code.nameField] === input[code.nameField]
          const codeValue = kept ? String(old[code.codeField]) : await generateCode(conn, code.target, name, id)
          values = { ...values, [code.codeField]: codeValue }
          audit = { ...input, [code.codeField]: codeValue }
        }
        await tx.update(table).set({ ...values, updatedAt: sql`UTC_TIMESTAMP()` } as never).where(eq(idColumn, id))
        await writeAudit(tx, entityType, id, 'UPDATE', actor.userAccountId, old, audit)
      })
      return { ok: true }
    },
    { body: requireConfig(resource.updateBody ?? resource.createBody, 'updateBody', resource) },
  )
  return app
}

/** `POST /master/<path>/:id/archive` (body optional, `reason`). */
export function registerMasterArchive(app: BaseApp, resource: MasterResource) {
  app.post(
    `/master/${resource.path}/:id/archive`,
    ({ params, body, authUser }) => archiveMasterRow(resource.kind, parseId(params.id), body?.reason, requireUser(authUser)),
    { body: ArchiveBody },
  )
  return app
}

/** `POST /master/<path>/:id/restore`. */
export function registerMasterRestore(app: BaseApp, resource: MasterResource) {
  app.post(`/master/${resource.path}/:id/restore`, ({ params, authUser }) => restoreMasterRow(resource.kind, parseId(params.id), requireUser(authUser)))
  return app
}
