// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { eq } from 'drizzle-orm'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import { migrationStatements, userAccount, type MigrationGuard } from '@application-ola-sla/db'
import { writeAudit } from '../audit'
import { hashPassword } from '../auth/login'
import { extractInsertId, utcLogStamp } from '../lib/util'
import { db, pool, withTransaction } from './pool'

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
    case 'noRows':
      return !(await probeExists(guard.sql))
  }
}

async function ensureSeedAdmin() {
  const adminEmail = process.env.ADMIN_EMAIL ?? 'admin@example.local'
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
 * guards hold. SQL errors are never suppressed: a failing step aborts startup.
 */
async function initializeDatabase() {
  // Refuse to run unless the session really is in UTC.
  const [tzRows] = await pool.query<RowDataPacket[]>('SELECT @@session.time_zone AS tz')
  const sessionZone = String(tzRows[0]?.tz ?? '')
  if (sessionZone !== '+00:00') {
    throw new Error(`Database session time_zone is "${sessionZone}", expected "+00:00". Refusing to start.`)
  }

  for (const step of migrationStatements) {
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

    const [result] = await pool.query(statement)
    if (typeof step !== 'string' && step.logAffected) {
      const affected = Number((result as ResultSetHeader).affectedRows ?? 0)
      if (affected > 0) console.warn(`${utcLogStamp()} migration: ${step.logAffected}: ${affected}`)
    }
  }

  await ensureSeedAdmin()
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
