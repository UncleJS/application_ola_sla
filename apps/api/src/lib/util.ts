// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { ResultSetHeader } from 'mysql2'

/** `yyyy-MM-dd HH:mm:ss` in UTC, for log lines. */
export function utcLogStamp() {
  return `${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

export function nowUtcIso() {
  return new Date().toISOString()
}

export function extractInsertId(result: unknown) {
  if (Array.isArray(result)) {
    return Number((result[0] as ResultSetHeader | undefined)?.insertId ?? 0)
  }
  return Number((result as ResultSetHeader | undefined)?.insertId ?? 0)
}

/** snake_case (with optional _UTC suffix) → camelCase, matching the Drizzle field names. */
export function camelizeRow(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_UTC$/, '').replace(/_([a-z0-9])/gi, (_, c: string) => c.toUpperCase()),
      value,
    ]),
  )
}

/**
 * For PUT bodies: optional fields that are omitted (undefined) are dropped, so
 * the stored value stays unchanged; an explicit null still clears the column.
 */
export function keepIfOmitted<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>
}
