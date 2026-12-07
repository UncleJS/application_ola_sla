// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { sql } from 'drizzle-orm'
import { auditLog } from '@application-ola-sla/db'
import type { AuthUser } from './auth/guard'
import type { Executor } from './db/pool'

const AUDIT_REDACTED_KEYS = new Set(['password', 'passwordHash', 'password_hash'])

/**
 * Strip secrets (password hashes, plain passwords) and generated *_active
 * columns from anything written to the audit log.
 */
export function sanitizeAuditData(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 4) return value ?? null
  if (Array.isArray(value)) return value.map((item) => sanitizeAuditData(item, depth + 1))
  if (value instanceof Date || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (AUDIT_REDACTED_KEYS.has(key) || /(_active|Active)$/.test(key)) continue
    if (item === undefined) continue
    out[key] = sanitizeAuditData(item, depth + 1)
  }
  return out
}

/** Write an audit row with the caller's executor, so it commits with the change. */
export async function writeAudit(
  exec: Executor,
  entityType: string,
  entityId: number,
  actionType: string,
  userId: number | null,
  oldData: unknown,
  newData: unknown,
) {
  await exec.insert(auditLog).values({
    entityType,
    entityId,
    actionType,
    changedByUserId: userId,
    oldData: sanitizeAuditData(oldData) as never,
    newData: sanitizeAuditData(newData) as never,
    changedAt: sql`UTC_TIMESTAMP()`,
  })
}

/** Write many audit rows in a few multi-row inserts (e.g. one CREATE per imported result). */
export async function writeAuditMany(
  exec: Executor,
  entries: { entityType: string; entityId: number; actionType: string; oldData: unknown; newData: unknown }[],
  userId: number | null,
) {
  for (let i = 0; i < entries.length; i += 500) {
    await exec.insert(auditLog).values(entries.slice(i, i + 500).map((e) => ({
      entityType: e.entityType,
      entityId: e.entityId,
      actionType: e.actionType,
      changedByUserId: userId,
      oldData: sanitizeAuditData(e.oldData) as never,
      newData: sanitizeAuditData(e.newData) as never,
      changedAt: sql`UTC_TIMESTAMP()`,
    })))
  }
}

/** Non-admins never see the before/after data of user-account audit rows. */
export function redactAuditForViewer<T extends { entityType: string }>(rows: T[], viewer: AuthUser): T[] {
  if (viewer.isAdmin) return rows
  return rows.map((row) =>
    row.entityType === 'user_account'
      ? ({ ...row, oldData: null, newData: null, ...('details' in row ? { details: null } : {}) } as T)
      : row,
  )
}
