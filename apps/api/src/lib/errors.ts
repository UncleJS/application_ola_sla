// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/** Business-logic error that carries its own HTTP status code. */
export class HttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message)
    this.name = 'HttpError'
  }
}

export type MappedError = { status: number; message: string; retryAfterSeconds?: number }

/** MariaDB errno values we translate into client-facing HTTP errors. */
export const DB_ERRNO = {
  DUPLICATE_ENTRY: 1062,
  ROW_IS_REFERENCED: 1451,
  NO_REFERENCED_ROW: 1452,
  LOCK_WAIT_TIMEOUT: 1205,
  DEADLOCK: 1213,
  INCORRECT_STRING_VALUE: 1366,
  DATA_TOO_LONG: 1406,
  TOO_MANY_CONNECTIONS: 1040,
  STATEMENT_TIMEOUT: 1969,
} as const

/** Transaction conflicts that succeed when the whole transaction is retried. */
export function isTransientDbConflict(err: unknown): boolean {
  const errno = dbErrno(err)
  return errno === DB_ERRNO.DEADLOCK || errno === DB_ERRNO.LOCK_WAIT_TIMEOUT
}

/** Driver/socket error codes that mean the database cannot be reached right now. */
const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'PROTOCOL_ENQUEUE_AFTER_QUIT',
  'POOL_CLOSED',
  'POOL_ACQUIRE_TIMEOUT',
])

/** True when err says the database is down or unreachable (not a bad query). */
export function isDbUnavailable(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const { code, errno } = err as { code?: unknown; errno?: unknown }
  if (typeof code === 'string' && DB_UNAVAILABLE_CODES.has(code)) return true
  return errno === DB_ERRNO.TOO_MANY_CONNECTIONS || errno === DB_ERRNO.STATEMENT_TIMEOUT
}

/** True for the RangeError a too deeply nested request value causes. */
export function isStackOverflow(err: unknown): boolean {
  return err instanceof RangeError && /call stack/i.test(err.message)
}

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
  if (isDbUnavailable(err)) {
    return { status: 503, message: 'The database is temporarily unavailable. Try again shortly.', retryAfterSeconds: 5 }
  }
  switch (dbErrno(err)) {
    case DB_ERRNO.DEADLOCK:
    case DB_ERRNO.LOCK_WAIT_TIMEOUT:
      return { status: 503, message: 'The server is busy with a conflicting change. Try again.', retryAfterSeconds: 1 }
    case DB_ERRNO.INCORRECT_STRING_VALUE:
      return { status: 422, message: 'A text value cannot be stored (invalid characters).' }
    case DB_ERRNO.DATA_TOO_LONG:
      return { status: 422, message: 'A value is too long for its field.' }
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

/** Where the error was raised: while reading the request, or in the route handler. */
export type ErrorContext = {
  /**
   * True while the request is parsed, transformed and validated (before any
   * handler runs). A stack overflow there comes from a hostile body: 400.
   * In a handler it is a bug: 500.
   */
  duringRequestParsing?: boolean
}

/**
 * Turn any error into { status, message }. HttpError keeps its own status and
 * message, known DB errors map to 409/422/503 (marked `fromDb`, so the caller
 * can log them), Elysia framework errors keep their meaning, and everything
 * else becomes an opaque 500.
 */
export function resolveError(
  err: unknown,
  code?: string | number,
  context: ErrorContext = {},
): MappedError & { internal: boolean; fromDb?: true } {
  if (err instanceof HttpError) {
    return { status: err.statusCode, message: err.message, internal: false }
  }
  const mapped = mapDbError(err)
  if (mapped) return { ...mapped, internal: false, fromDb: true }
  if (isStackOverflow(err) && (code === 'PARSE' || code === 'VALIDATION' || context.duringRequestParsing === true)) {
    return { status: 400, message: 'The request body is nested too deeply.', internal: false }
  }
  if (typeof code === 'string' && ELYSIA_CODE_STATUS[code]) {
    return { ...ELYSIA_CODE_STATUS[code], internal: false }
  }
  return { status: 500, message: 'An unexpected error occurred.', internal: true }
}

/** Short, body-free description of a DB error for logs: errno and driver code only. */
export function dbErrorTag(err: unknown): string {
  const { code } = (err && typeof err === 'object' ? err : {}) as { code?: unknown }
  const errno = dbErrno(err)
  return [errno === undefined ? null : `errno ${errno}`, typeof code === 'string' ? code : null].filter(Boolean).join(' ') || 'unknown'
}
