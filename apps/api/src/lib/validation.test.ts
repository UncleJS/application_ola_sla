// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { HttpError } from './errors'
import {
  assertOptionalIsoDate,
  isValidIsoDate,
  jwtSecretProblem,
  nextVersionNumber,
  parseDecimal,
  parseId,
  parseIntParam,
  passwordProblem,
  pickUniqueCode,
  toSlug,
  validateApproverIds,
} from './validation'

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn()
  } catch (error) {
    return error instanceof HttpError ? error.statusCode : -1
  }
  return undefined
}

describe('isValidIsoDate', () => {
  test('accepts real calendar dates', () => {
    for (const value of ['2026-01-01', '2026-12-31', '2024-02-29', '2000-02-29', '1999-06-30']) {
      expect(isValidIsoDate(value)).toBe(true)
    }
  })

  test('rejects impossible dates', () => {
    for (const value of ['2026-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-01-32']) {
      expect(isValidIsoDate(value)).toBe(false)
    }
  })

  test('rejects other formats', () => {
    for (const value of ['2026-1-01', '26-01-01', '01/02/2026', '2026-01-01T00:00:00Z', ' 2026-01-01', '', 'abc']) {
      expect(isValidIsoDate(value)).toBe(false)
    }
    expect(isValidIsoDate(20260101)).toBe(false)
    expect(isValidIsoDate(null)).toBe(false)
  })

  test('assertOptionalIsoDate allows null/undefined and throws 422 otherwise', () => {
    expect(statusOf(() => assertOptionalIsoDate(null, 'effectiveFrom'))).toBeUndefined()
    expect(statusOf(() => assertOptionalIsoDate(undefined, 'effectiveFrom'))).toBeUndefined()
    expect(statusOf(() => assertOptionalIsoDate('2026-02-30', 'effectiveFrom'))).toBe(422)
  })
})

describe('validateApproverIds', () => {
  const active = new Set([1, 2, 3, 4])

  test('de-duplicates while keeping order', () => {
    expect(validateApproverIds([3, 2, 3, 2, 4], 1, active)).toEqual([3, 2, 4])
  })

  test('rejects the submitter with 422', () => {
    expect(statusOf(() => validateApproverIds([2, 1], 1, active))).toBe(422)
  })

  test('rejects unknown or archived users with 422', () => {
    expect(statusOf(() => validateApproverIds([2, 99], 1, active))).toBe(422)
  })

  test('rejects an empty list with 422', () => {
    expect(statusOf(() => validateApproverIds([], 1, active))).toBe(422)
  })
})

describe('nextVersionNumber', () => {
  test('is 1 with no versions', () => {
    expect(nextVersionNumber([])).toBe(1)
  })

  test('is MAX + 1, not source + 1', () => {
    // Cloning version 1 when versions 1..3 exist must yield 4, not 2.
    expect(nextVersionNumber([1, 2, 3])).toBe(4)
    expect(nextVersionNumber([3, 1, 2])).toBe(4)
  })

  test('ignores nulls and handles gaps', () => {
    expect(nextVersionNumber([1, null, 5, undefined])).toBe(6)
  })
})

describe('toSlug', () => {
  test('lowercases and replaces non-alphanumerics', () => {
    expect(toSlug('  Acme Corp. (EU)  ')).toBe('acme-corp-eu')
  })

  test('bu_code slugs leave room for a -N suffix within 50 chars', () => {
    const slug = toSlug('A'.repeat(200), 50)
    expect(slug.length).toBeLessThanOrEqual(44)
    expect(pickUniqueCode(slug, new Set([slug, ...Array.from({ length: 9998 }, (_, i) => `${slug}-${i + 2}`)])).length).toBeLessThanOrEqual(50)
  })

  test('never ends in a dash after truncation', () => {
    const slug = toSlug(`${'a'.repeat(43)} b`, 50)
    expect(slug.endsWith('-')).toBe(false)
  })

  test('default length stays within 100-char code columns', () => {
    expect(toSlug('x'.repeat(500)).length).toBeLessThanOrEqual(94)
  })
})

describe('pickUniqueCode', () => {
  test('returns the base, or the first free -N', () => {
    expect(pickUniqueCode('acme', new Set())).toBe('acme')
    expect(pickUniqueCode('acme', new Set(['acme', 'acme-2']))).toBe('acme-3')
  })
})

describe('parseDecimal', () => {
  test('accepts numbers and numeric strings', () => {
    expect(parseDecimal(99.5, 'targetValue')).toBe('99.5')
    expect(parseDecimal('99.9500', 'targetValue')).toBe('99.95')
    expect(parseDecimal('-0.25', 'targetValue')).toBe('-0.25')
    expect(parseDecimal('007', 'targetValue')).toBe('7')
  })

  test('maps null/empty to null', () => {
    expect(parseDecimal(null, 'targetValue')).toBeNull()
    expect(parseDecimal(undefined, 'targetValue')).toBeNull()
    expect(parseDecimal('  ', 'targetValue')).toBeNull()
  })

  test('rejects non-numeric, too precise or out-of-range values with 422', () => {
    expect(statusOf(() => parseDecimal('abc', 'targetValue'))).toBe(422)
    expect(statusOf(() => parseDecimal('1e5', 'targetValue'))).toBe(422)
    expect(statusOf(() => parseDecimal('1.23456', 'targetValue'))).toBe(422)
    expect(statusOf(() => parseDecimal('1'.repeat(15), 'targetValue'))).toBe(422)
    expect(statusOf(() => parseDecimal(Number.NaN, 'targetValue'))).toBe(422)
  })
})

describe('parseDecimal: JSON number precision', () => {
  test('accepts JSON numbers with up to 15 significant digits', () => {
    expect(parseDecimal(12345678901.2345, 'targetValue')).toBe('12345678901.2345')
    expect(parseDecimal(99999999999999, 'targetValue')).toBe('99999999999999')
  })
  test('rejects JSON numbers that may already be rounded, but accepts the same value as a string', () => {
    expect(statusOf(() => parseDecimal(12345678901234.5678, 'targetValue'))).toBe(422)
    expect(statusOf(() => parseDecimal(0.1 + 0.2, 'targetValue'))).toBe(422)
    expect(parseDecimal('12345678901234.5678', 'targetValue')).toBe('12345678901234.5678')
  })
})

describe('parseIntParam', () => {
  test('returns the fallback when absent', () => {
    expect(parseIntParam(undefined, 50, 1, 500, 'limit')).toBe(50)
    expect(parseIntParam('', 50, 1, 500, 'limit')).toBe(50)
  })
  test('accepts integers in range (numbers or numeric strings)', () => {
    expect(parseIntParam('20', 50, 1, 500, 'limit')).toBe(20)
    expect(parseIntParam(0, 50, 0, 10, 'offset')).toBe(0)
  })
  test('rejects fractions, junk and out-of-range values with 422', () => {
    expect(statusOf(() => parseIntParam('1.5', 50, 1, 500, 'limit'))).toBe(422)
    expect(statusOf(() => parseIntParam('abc', 50, 1, 500, 'limit'))).toBe(422)
    expect(statusOf(() => parseIntParam('0', 50, 1, 500, 'limit'))).toBe(422)
    expect(statusOf(() => parseIntParam('501', 50, 1, 500, 'limit'))).toBe(422)
  })
  test('accepts plain decimal digits only (no hex, exponent, sign or spaces)', () => {
    for (const value of ['0x10', '1e3', ' 7', '7 ', '+5', '-1', '0b1', '1_000']) {
      expect(statusOf(() => parseIntParam(value, 50, 0, 1_000_000, 'offset'))).toBe(422)
    }
    expect(parseIntParam('0010', 50, 0, 1_000_000, 'offset')).toBe(10)
  })
})

describe('parseId', () => {
  test('accepts positive INT ids', () => {
    expect(parseId('42')).toBe(42)
  })
  test('rejects anything else with 404', () => {
    expect(statusOf(() => parseId('0'))).toBe(404)
    expect(statusOf(() => parseId('-1'))).toBe(404)
    expect(statusOf(() => parseId('1e3'))).toBe(404)
    expect(statusOf(() => parseId('2147483648'))).toBe(404)
  })
})

describe('jwtSecretProblem', () => {
  test('rejects missing, short and placeholder secrets', () => {
    expect(jwtSecretProblem(undefined)).not.toBeNull()
    expect(jwtSecretProblem('short-secret')).not.toBeNull()
    expect(jwtSecretProblem('change_me_super_secret_jwt_value_that_is_long')).not.toBeNull()
  })
  test('accepts a 32+ byte random secret', () => {
    expect(jwtSecretProblem('q8V1t5Kx0Zr2pL9mN4bH7cJ3wE6yA1sD')).toBeNull()
  })
})

describe('passwordProblem', () => {
  test('requires 12+ characters with a letter and a digit', () => {
    expect(passwordProblem('short1a')).not.toBeNull()
    expect(passwordProblem('abcdefghijklm')).not.toBeNull()
    expect(passwordProblem('1234567890123')).not.toBeNull()
    expect(passwordProblem('abcdefghijk1')).toBeNull()
  })
})
