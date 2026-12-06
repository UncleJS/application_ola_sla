// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { eq } from 'drizzle-orm'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import { REQUIRED_LOOKUP_CODES, migrationStatements, userAccount, type MigrationGuard, type MigrationTask } from '@application-ola-sla/db'
import { writeAudit } from '../audit'
import { hashPassword } from '../auth/login'
import { EMAIL_MAX_LENGTH, codePointLength, normalizeEmail } from '../lib/text'
import { extractInsertId, utcLogStamp } from '../lib/util'
import { db, pool, untimedPool, withTransaction } from './pool'

async function probeExists(statement: string, params: unknown[] = []) {
  const [rows] = await pool.query<RowDataPacket[]>(statement, params)
  return rows.length > 0
}

/** Evaluate one migration guard against information_schema (or a probe query). */
export async function guardHolds(guard: MigrationGuard): Promise<boolean> {
  switch (guard.kind) {
    case 'columnExists':
    case 'columnMissing': {
      const exists = await probeExists(
        'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
        [guard.table, guard.column],
      )
      return guard.kind === 'columnExists' ? exists : !exists
    }
    case 'tableExists':
    case 'tableMissing': {
      const exists = await probeExists(
        'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1',
        [guard.table],
      )
      return guard.kind === 'tableExists' ? exists : !exists
    }
    case 'constraintExists':
    case 'constraintMissing': {
      const exists = await probeExists(
        'SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? LIMIT 1',
        [guard.table, guard.constraint],
      )
      return guard.kind === 'constraintExists' ? exists : !exists
    }
    case 'indexExists':
    case 'indexMissing': {
      const exists = await probeExists(
        'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1',
        [guard.table, guard.index],
      )
      return guard.kind === 'indexExists' ? exists : !exists
    }
    case 'fkDeleteRuleIsNot': {
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? LIMIT 1',
        [guard.table, guard.constraint],
      )
      return rows.length > 0 && String(rows[0].DELETE_RULE).toUpperCase() !== guard.deleteRule.toUpperCase()
    }
    case 'columnCollationIsNot': {
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
        [guard.table, guard.column],
      )
      return rows.length > 0 && String(rows[0].COLLATION_NAME ?? '').toLowerCase() !== guard.collation.toLowerCase()
    }
    case 'noRows':
      return !(await probeExists(guard.sql))
  }
}

type EmailRow = { id: number; email: string; active: boolean }

/**
 * Plan the rewrite of stored e-mail addresses to their canonical form.
 * Returns the rows to update, or throws when two active accounts would end up
 * with the same address (that needs a human decision, never a silent merge).
 */
export function planEmailNormalization(rows: readonly EmailRow[]): { id: number; email: string }[] {
  const activeByEmail = new Map<string, number[]>()
  const tooLong: EmailRow[] = []
  for (const row of rows) {
    // Applies to archived rows too: every row is rewritten into VARCHAR(255).
    if (codePointLength(normalizeEmail(row.email)) > EMAIL_MAX_LENGTH) tooLong.push(row)
    if (!row.active) continue
    const key = normalizeEmail(row.email)
    activeByEmail.set(key, [...(activeByEmail.get(key) ?? []), row.id])
  }
  const clashes = [...activeByEmail.entries()].filter(([, ids]) => ids.length > 1)
  const problems: string[] = []
  if (clashes.length > 0) {
    const detail = clashes.map(([email, ids]) => `${email} (user_account_id ${ids.join(', ')})`).join('; ')
    problems.push(
      `these active accounts differ only by letter case, Unicode form or surrounding spaces: ${detail}. Archive one account of each group (set archived_at_UTC) or change its email_address`,
    )
  }
  if (tooLong.length > 0) {
    const detail = tooLong.map((row) => `user_account_id ${row.id}`).join(', ')
    problems.push(
      `these addresses are longer than ${EMAIL_MAX_LENGTH} characters once lower-cased (some letters, such as 'İ', lengthen): ${detail}. Shorten their email_address`,
    )
  }
  if (problems.length > 0) {
    throw new Error(
      `Cannot normalise e-mail addresses: ${problems.join('; and ')}. The API cannot start until this is fixed, so make the change directly in the database with SQL (for example in phpMyAdmin at http://127.0.0.1:10205, table user_account), then restart the API.`,
    )
  }
  return rows.filter((row) => normalizeEmail(row.email) !== row.email).map((row) => ({ id: row.id, email: normalizeEmail(row.email) }))
}

async function normalizeUserEmails() {
  await withTransaction(async ({ conn }) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT user_account_id, email_address, archived_at_UTC IS NULL AS is_active FROM user_account FOR UPDATE',
    )
    const updates = planEmailNormalization(
      rows.map((row) => ({ id: Number(row.user_account_id), email: String(row.email_address), active: Number(row.is_active) === 1 })),
    )
    for (const update of updates) {
      await conn.query('UPDATE user_account SET email_address = ? WHERE user_account_id = ?', [update.email, update.id])
    }
    if (updates.length > 0) console.warn(`${utcLogStamp()} migration: normalised stored e-mail addresses: ${updates.length}`)
  })
}

const migrationTasks: Record<MigrationTask, () => Promise<void>> = {
  normalizeUserEmails,
}

async function ensureSeedAdmin() {
  const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL ?? 'admin@example.local')
  const existing = await db.select().from(userAccount).where(eq(userAccount.emailAddress, adminEmail)).limit(1)
  if (existing.length > 0) return

  // Fail fast: never seed an admin account with a hardcoded fallback password.
  const adminPassword = process.env.ADMIN_PASSWORD
  if (!adminPassword) {
    throw new Error('ADMIN_PASSWORD environment variable is required to seed the initial admin account. Set it in the repo-local .env file.')
  }

  const fullName = process.env.ADMIN_FULL_NAME ?? 'Local Admin'
  await withTransaction(async ({ tx }) => {
    const result = await tx.insert(userAccount).values({
      fullName,
      emailAddress: adminEmail,
      passwordHash: await hashPassword(adminPassword),
      isAdmin: 1,
    })
    const insertedId = extractInsertId(result)
    await writeAudit(tx, 'user_account', insertedId, 'CREATE', insertedId, null, { fullName, emailAddress: adminEmail, isAdmin: true })
  })
}

/**
 * Apply every migration step in order. Guarded steps run only when all their
 * guards hold. A failing step aborts startup, except steps marked nonFatal
 * (data seeds), whose error is logged before the runner carries on.
 */
async function initializeDatabase() {
  // Refuse to run unless the session really is in UTC.
  const [tzRows] = await pool.query<RowDataPacket[]>('SELECT @@session.time_zone AS tz')
  const sessionZone = String(tzRows[0]?.tz ?? '')
  if (sessionZone !== '+00:00') {
    throw new Error(`Database session time_zone is "${sessionZone}", expected "+00:00". Refusing to start.`)
  }

  for (const step of migrationStatements) {
    if (typeof step !== 'string' && 'task' in step) {
      await migrationTasks[step.task]()
      continue
    }
    const statement = typeof step === 'string' ? step : step.sql

    if (typeof step !== 'string') {
      if (step.onlyIfColumnExists) {
        const holds = await guardHolds({ kind: 'columnExists', ...step.onlyIfColumnExists })
        if (!holds) continue
      }
      let guardsHold = true
      for (const guard of step.when ?? []) {
        if (!(await guardHolds(guard))) {
          guardsHold = false
          break
        }
      }
      if (!guardsHold) continue
      if (step.skipIfRowsExist && (await probeExists(step.skipIfRowsExist))) {
        console.warn(`${utcLogStamp()} migration step skipped (probe returned rows): ${statement.slice(0, 80)}…`)
        continue
      }
    }

    let result: unknown
    try {
      ;[result] = await untimedPool.query(statement)
    } catch (error) {
      if (typeof step === 'string' || !step.nonFatal) throw error
      const reason = error instanceof Error ? error.message : String(error)
      console.error(`${utcLogStamp()} migration seed step failed (continuing): ${statement.replace(/\s+/g, ' ').slice(0, 100)}… ${reason}`)
      continue
    }
    if (typeof step !== 'string' && step.logAffected) {
      const affected = Number((result as ResultSetHeader).affectedRows ?? 0)
      if (affected > 0) console.warn(`${utcLogStamp()} migration: ${step.logAffected}: ${affected}`)
    }
  }

  await assertRequiredLookups()
  await ensureSeedAdmin()
}

/**
 * Which required lookup codes are missing, as "table.column: CODE, CODE".
 * `present` maps each table to the codes found in it.
 */
export function missingLookupCodes(present: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const missing: string[] = []
  for (const { table, column, codes } of REQUIRED_LOOKUP_CODES) {
    const found = present.get(table) ?? new Set<string>()
    const absent = codes.filter((code) => !found.has(code))
    if (absent.length > 0) missing.push(`${table}.${column}: ${absent.join(', ')}`)
  }
  return missing
}

/** Refuse to start when the lookup rows the API depends on are missing. */
async function assertRequiredLookups() {
  const present = new Map<string, Set<string>>()
  for (const { table, column } of REQUIRED_LOOKUP_CODES) {
    // Table and column names come from the constant list, never from input.
    const [rows] = await untimedPool.query<RowDataPacket[]>(`SELECT \`${column}\` AS code FROM \`${table}\``)
    present.set(table, new Set(rows.map((row) => String(row.code))))
  }
  const missing = missingLookupCodes(present)
  if (missing.length > 0) {
    throw new Error(
      `Required lookup rows are missing, so the install is broken: ${missing.join('; ')}. The seed statements did not add them (for example a row with the same name but a different code exists). Fix the rows in the database with SQL, then restart the API.`,
    )
  }
}

// Run schema migration + seed exactly once per process. A failed attempt
// clears the memo so the next call can retry instead of caching the failure.
let initializeDatabasePromise: Promise<void> | null = null
export function initializeDatabaseOnce() {
  initializeDatabasePromise ??= initializeDatabase().catch((error) => {
    initializeDatabasePromise = null
    throw error
  })
  return initializeDatabasePromise
}
