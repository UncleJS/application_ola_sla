// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { HttpError, mapDbError, resolveError } from './errors'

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
