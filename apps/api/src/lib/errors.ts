// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/** Business-logic error that carries its own HTTP status code. */
export class HttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message)
    this.name = 'HttpError'
  }
}

export type MappedError = { status: number; message: string }

/** MariaDB errno values we translate into client-facing HTTP errors. */
export const DB_ERRNO = {
  DUPLICATE_ENTRY: 1062,
  ROW_IS_REFERENCED: 1451,
  NO_REFERENCED_ROW: 1452,
} as const

/** Read the numeric errno from a mysql2 error (or anything shaped like one). */
export function dbErrno(err: unknown): number | undefined {
  if (err && typeof err === 'object' && 'errno' in err) {
    const value = (err as { errno?: unknown }).errno
    return typeof value === 'number' ? value : undefined
  }
  return undefined
}

/**
 * Map a known database error to an HTTP status with a generic message.
 * Never exposes the raw SQL or driver message. Returns null for unknown errors.
 */
export function mapDbError(err: unknown): MappedError | null {
  switch (dbErrno(err)) {
    case DB_ERRNO.DUPLICATE_ENTRY:
      return { status: 409, message: 'A record with the same unique value already exists.' }
    case DB_ERRNO.NO_REFERENCED_ROW:
      return { status: 422, message: 'A referenced record does not exist.' }
    case DB_ERRNO.ROW_IS_REFERENCED:
      return { status: 409, message: 'The record is still referenced by other records.' }
    default:
      return null
  }
}

/** Status codes Elysia raises for its own built-in errors. */
const ELYSIA_CODE_STATUS: Record<string, MappedError> = {
  VALIDATION: { status: 422, message: 'Request validation failed.' },
  NOT_FOUND: { status: 404, message: 'Not found.' },
  PARSE: { status: 400, message: 'Malformed request body.' },
  INVALID_COOKIE_SIGNATURE: { status: 400, message: 'Invalid cookie signature.' },
}

/**
 * Turn any error into { status, message }. HttpError keeps its own status and
 * message, known DB errors map to 409/422, Elysia framework errors keep their
 * meaning, and everything else becomes an opaque 500.
 */
export function resolveError(err: unknown, code?: string | number): MappedError & { internal: boolean } {
  if (err instanceof HttpError) {
    return { status: err.statusCode, message: err.message, internal: false }
  }
  const mapped = mapDbError(err)
  if (mapped) return { ...mapped, internal: false }
  if (typeof code === 'string' && ELYSIA_CODE_STATUS[code]) {
    return { ...ELYSIA_CODE_STATUS[code], internal: false }
  }
  return { status: 500, message: 'An unexpected error occurred.', internal: true }
}
