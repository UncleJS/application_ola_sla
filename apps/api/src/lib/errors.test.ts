// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { HttpError, dbErrorTag, isDbUnavailable, isTransientDbConflict, mapDbError, resolveError } from './errors'

function dbError(errno: number, message: string) {
  return Object.assign(new Error(message), { errno, code: 'ER_X', sql: 'INSERT INTO secret_table ...' })
}

describe('mapDbError', () => {
  test('maps duplicate entry (1062) to 409 with a generic message', () => {
    const mapped = mapDbError(dbError(1062, "Duplicate entry 'x' for key 'uq_client_code'"))
    expect(mapped?.status).toBe(409)
    expect(mapped?.message).not.toContain('uq_client_code')
    expect(mapped?.message).not.toContain('INSERT')
  })

  test('maps missing foreign key target (1452) to 422', () => {
    const mapped = mapDbError(dbError(1452, 'Cannot add or update a child row: a foreign key constraint fails (`db`.`t`)'))
    expect(mapped?.status).toBe(422)
    expect(mapped?.message).not.toContain('constraint')
  })

  test('returns null for unknown errors', () => {
    expect(mapDbError(dbError(1064, 'You have an error in your SQL syntax'))).toBeNull()
    expect(mapDbError(new Error('boom'))).toBeNull()
    expect(mapDbError(null)).toBeNull()
    expect(mapDbError('text')).toBeNull()
  })
})

describe('resolveError', () => {
  test('keeps HttpError status and message', () => {
    expect(resolveError(new HttpError(409, 'Version is not under review.'))).toEqual({
      status: 409,
      message: 'Version is not under review.',
      internal: false,
    })
  })

  test('maps DB errors before falling back to 500', () => {
    expect(resolveError(dbError(1062, 'dup')).status).toBe(409)
    expect(resolveError(dbError(1452, 'fk')).status).toBe(422)
  })

  test('maps Elysia validation and not-found codes', () => {
    expect(resolveError(new Error('x'), 'VALIDATION').status).toBe(422)
    expect(resolveError(new Error('x'), 'NOT_FOUND').status).toBe(404)
  })

  test('hides raw messages of unknown errors behind a generic 500', () => {
    const resolved = resolveError(dbError(1064, 'You have an error in your SQL syntax near SELECT'), 'UNKNOWN')
    expect(resolved.status).toBe(500)
    expect(resolved.internal).toBe(true)
    expect(resolved.message).not.toContain('SQL')
  })
})

describe('database availability and conflicts', () => {
  test('deadlock (1213) and lock wait timeout (1205) are a retryable 503', () => {
    for (const errno of [1213, 1205]) {
      const mapped = mapDbError(dbError(errno, 'Deadlock found when trying to get lock'))
      expect(mapped?.status).toBe(503)
      expect(mapped?.retryAfterSeconds).toBeGreaterThan(0)
      expect(mapped?.message).not.toContain('Deadlock')
      expect(isTransientDbConflict(dbError(errno, 'x'))).toBe(true)
    }
    expect(isTransientDbConflict(dbError(1062, 'dup'))).toBe(false)
  })

  test('text the column cannot hold (1366, 1406) is 422', () => {
    expect(mapDbError(dbError(1366, "Incorrect string value: '\\xF0' for column `secret`"))?.status).toBe(422)
    expect(mapDbError(dbError(1406, "Data too long for column 'notes'"))?.status).toBe(422)
    expect(mapDbError(dbError(1366, 'x'))?.message).not.toContain('column')
  })

  test('connection failures are 503 with Retry-After', () => {
    for (const code of ['ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT', 'PROTOCOL_SEQUENCE_TIMEOUT', 'POOL_ACQUIRE_TIMEOUT']) {
      const error = Object.assign(new Error('connect failed'), { code })
      expect(isDbUnavailable(error)).toBe(true)
      const resolved = resolveError(error, 'UNKNOWN')
      expect(resolved.status).toBe(503)
      expect(resolved.retryAfterSeconds).toBeGreaterThan(0)
      expect(resolved.internal).toBe(false)
    }
    expect(isDbUnavailable(dbError(1062, 'dup'))).toBe(false)
    expect(isDbUnavailable(new Error('boom'))).toBe(false)
  })

  test('a stack overflow while reading the request is 400, other RangeErrors stay 500', () => {
    const overflow = () => new RangeError('Maximum call stack size exceeded')
    expect(resolveError(overflow(), 'UNKNOWN', { duringRequestParsing: true }).status).toBe(400)
    expect(resolveError(overflow(), 'PARSE').status).toBe(400)
    expect(resolveError(overflow(), 'VALIDATION').status).toBe(400)
    expect(resolveError(overflow(), 'PARSE', { duringRequestParsing: false })).toMatchObject({ status: 400, internal: false })
    expect(resolveError(new RangeError('Invalid array length'), 'UNKNOWN', { duringRequestParsing: true })).toMatchObject({ status: 500, internal: true })
  })

  test('a stack overflow inside a handler is an internal 500, not a client error', () => {
    const overflow = new RangeError('Maximum call stack size exceeded')
    expect(resolveError(overflow, 'UNKNOWN')).toMatchObject({ status: 500, internal: true })
    expect(resolveError(overflow, 'UNKNOWN', { duringRequestParsing: false })).toMatchObject({ status: 500, internal: true })
    expect(resolveError(overflow, 'UNKNOWN', { duringRequestParsing: false }).message).not.toContain('nested')
  })

  test('DB-mapped errors are marked so the error hook logs them', () => {
    expect(resolveError(dbError(1366, 'bad string')).fromDb).toBe(true)
    expect(resolveError(dbError(1406, 'too long')).fromDb).toBe(true)
    expect(resolveError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })).fromDb).toBe(true)
    expect(resolveError(new HttpError(422, 'x')).fromDb).toBeUndefined()
    expect(resolveError(new Error('x'), 'VALIDATION').fromDb).toBeUndefined()
  })

  test('the log tag names errno and code but never the SQL or message', () => {
    const tag = dbErrorTag(dbError(1406, "Data too long for column 'secret' at row 1"))
    expect(tag).toBe('errno 1406 ER_X')
    expect(tag).not.toContain('secret')
    expect(dbErrorTag(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe('ECONNRESET')
    expect(dbErrorTag(new Error('x'))).toBe('unknown')
  })
})
