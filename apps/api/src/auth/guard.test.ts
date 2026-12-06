// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { PUBLIC_ROUTES, TOKEN_REVOKED_MESSAGE, checkTokenVersion } from './guard'

describe('checkTokenVersion', () => {
  test('accepts only the exact current version', () => {
    expect(checkTokenVersion({ tv: 0 }, 0)).toBe('ok')
    expect(checkTokenVersion({ tv: 7 }, 7)).toBe('ok')
  })
  test('an older (or any other) version is revoked', () => {
    expect(checkTokenVersion({ tv: 0 }, 1)).toBe('revoked')
    expect(checkTokenVersion({ tv: 6 }, 7)).toBe('revoked')
    expect(checkTokenVersion({ tv: 8 }, 7)).toBe('revoked')
  })
  test('ignores issue times entirely', () => {
    // A token issued "after" the change with a stale version is still revoked.
    expect(checkTokenVersion({ tv: 0, iat: 9e9, iatMs: 9e12 }, 1)).toBe('revoked')
  })
  test('a token without a usable version claim is invalid', () => {
    expect(checkTokenVersion({}, 0)).toBe('invalid')
    expect(checkTokenVersion({ tv: '0' }, 0)).toBe('invalid')
    expect(checkTokenVersion({ tv: 0.5 }, 0)).toBe('invalid')
    expect(checkTokenVersion({ tv: -1 }, 0)).toBe('invalid')
    expect(checkTokenVersion({ tv: null }, 0)).toBe('invalid')
  })
  test('the database value may arrive as a string', () => {
    expect(checkTokenVersion({ tv: 3 }, '3' as unknown as number)).toBe('ok')
  })
  test('revocation has its own message', () => {
    expect(TOKEN_REVOKED_MESSAGE).toBe('Your password was changed; sign in again.')
  })
})

describe('PUBLIC_ROUTES', () => {
  test('the raw OpenAPI document of the swagger plugin is not public', () => {
    expect([...PUBLIC_ROUTES]).not.toContain('/docs/json')
  })
})
