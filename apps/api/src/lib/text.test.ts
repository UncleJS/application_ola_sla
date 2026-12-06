// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import {
  EMAIL_MAX_LENGTH,
  emailProblem,
  codePointLength,
  emailThrottleKey,
  hasLoneSurrogate,
  isBlank,
  isExactDecimalNumber,
  jsonValueProblem,
  normalizeEmail,
  textProblem,
  utf8ByteLength,
} from './text'

const EMOJI = '\u{1F600}'

describe('hasLoneSurrogate', () => {
  test('accepts ordinary text and paired surrogates', () => {
    expect(hasLoneSurrogate('plain ascii')).toBe(false)
    expect(hasLoneSurrogate(`smile ${EMOJI}${EMOJI}`)).toBe(false)
    expect(hasLoneSurrogate('')).toBe(false)
  })
  test('finds a high or low surrogate on its own', () => {
    expect(hasLoneSurrogate('a\ud800b')).toBe(true)
    expect(hasLoneSurrogate('a\udc00')).toBe(true)
    expect(hasLoneSurrogate('\ud800')).toBe(true)
    // an emoji cut in half
    expect(hasLoneSurrogate(EMOJI.slice(0, 1))).toBe(true)
    // reversed pair
    expect(hasLoneSurrogate('\ude00\ud83d')).toBe(true)
  })
})

describe('codePointLength / utf8ByteLength', () => {
  test('count code points, not UTF-16 units', () => {
    expect(codePointLength(EMOJI.repeat(255))).toBe(255)
    expect(EMOJI.repeat(255).length).toBe(510)
    expect(codePointLength('héllo')).toBe(5)
  })
  test('count UTF-8 bytes like MariaDB utf8mb4', () => {
    expect(utf8ByteLength('abc')).toBe(3)
    expect(utf8ByteLength('é')).toBe(2)
    expect(utf8ByteLength('€')).toBe(3)
    expect(utf8ByteLength(EMOJI)).toBe(4)
    expect(utf8ByteLength('é'.repeat(40000))).toBe(80000)
    expect(utf8ByteLength('é'.repeat(40000))).toBe(new TextEncoder().encode('é'.repeat(40000)).length)
  })
})

describe('isBlank', () => {
  test('treats empty and whitespace-only as blank', () => {
    expect(isBlank('')).toBe(true)
    expect(isBlank('   \t\n')).toBe(true)
    expect(isBlank('  ')).toBe(true)
    expect(isBlank(' x ')).toBe(false)
  })
})

describe('textProblem', () => {
  const name = { min: 1, max: 255, maxBytes: 0 }
  const text = { min: 0, max: 65535, maxBytes: 65535 }
  test('accepts valid values', () => {
    expect(textProblem('Acme', name)).toBeNull()
    expect(textProblem(EMOJI.repeat(255), name)).toBeNull()
    expect(textProblem('', text)).toBeNull()
    expect(textProblem('a'.repeat(65535), text)).toBeNull()
  })
  test('rejects blank required values, lone surrogates and over-long values', () => {
    expect(textProblem('', name)).not.toBeNull()
    expect(textProblem('   ', name)).toContain('blank')
    expect(textProblem('a\ud800', name)).toContain('surrogate')
    expect(textProblem(EMOJI.repeat(256), name)).toContain('at most 255')
    expect(textProblem('é'.repeat(40000), text)).toContain('bytes')
    expect(textProblem(EMOJI.repeat(16384), text)).toContain('bytes')
  })
})

describe('normalizeEmail / emailThrottleKey', () => {
  test('normalizeEmail trims, applies NFC and lower-cases but keeps accents', () => {
    expect(normalizeEmail('  Alice@Example.COM ')).toBe('alice@example.com')
    expect(normalizeEmail('José@x.test')).toBe('josé@x.test')
    expect(normalizeEmail('JOSÉ@x.test')).toBe('josé@x.test')
    expect(normalizeEmail('jose@x.test')).not.toBe(normalizeEmail('josé@x.test'))
  })
  test('emailThrottleKey also folds accents so variants share one budget', () => {
    const key = emailThrottleKey('victim@x.test')
    for (const variant of ['VICTIM@x.test', '  victim@x.test  ', 'víctim@x.test', 'VÍCTIM@X.TEST', 'vîctim@x.test', 'víctim@x.test']) {
      expect(emailThrottleKey(variant)).toBe(key)
    }
    expect(emailThrottleKey('other@x.test')).not.toBe(key)
  })
})

describe('emailProblem', () => {
  test('accepts up to 255 characters in canonical form', () => {
    expect(emailProblem(`${'a'.repeat(248)}@x.test`)).toBeNull()
    expect(emailProblem(`${'A'.repeat(248)}@X.TEST`)).toBeNull()
    expect(emailProblem(`${'İ'.repeat(124)}@x.test`)).toBeNull()
  })
  test('rejects input that lower-casing pushes past the column length', () => {
    expect(EMAIL_MAX_LENGTH).toBe(255)
    const value = `${'İ'.repeat(125)}@x.test` // 132 code points, 257 once lower-cased
    expect(emailProblem(value)).toMatch(/at most 255 characters long once lower-cased/)
  })
  test('keeps the plain text rules', () => {
    expect(emailProblem('')).not.toBeNull()
    expect(emailProblem('   ')).toBe('must not be blank')
    expect(emailProblem(`${'a'.repeat(256)}`)).toMatch(/at most 255/)
    expect(emailProblem('a\ud800@x.test')).toMatch(/surrogate/)
  })
})

describe('isExactDecimalNumber', () => {
  test('accepts numbers with up to 15 significant digits', () => {
    expect(isExactDecimalNumber(99.95)).toBe(true)
    expect(isExactDecimalNumber(0)).toBe(true)
    expect(isExactDecimalNumber(-0.0001)).toBe(true)
    expect(isExactDecimalNumber(123456789012345)).toBe(true)
    expect(isExactDecimalNumber(12345678901.2345)).toBe(true)
  })
  test('rejects values that may have lost digits, and non-finite values', () => {
    expect(isExactDecimalNumber(12345678901234.5678)).toBe(false)
    expect(isExactDecimalNumber(1234567890123456)).toBe(false)
    expect(isExactDecimalNumber(0.1 + 0.2)).toBe(false)
    expect(isExactDecimalNumber(1e21)).toBe(false)
    expect(isExactDecimalNumber(1e-7)).toBe(false)
    expect(isExactDecimalNumber(Number.NaN)).toBe(false)
    expect(isExactDecimalNumber(Number.POSITIVE_INFINITY)).toBe(false)
  })
})

describe('jsonValueProblem', () => {
  function nested(depth: number): unknown {
    let value: unknown = 1
    for (let i = 0; i < depth; i++) value = [value]
    return value
  }
  test('accepts ordinary bodies and empty values', () => {
    expect(jsonValueProblem({ a: [1, { b: 'x' }], c: null })).toBeNull()
    expect(jsonValueProblem(undefined)).toBeNull()
    expect(jsonValueProblem(nested(32))).toBeNull()
  })
  test('rejects nesting deeper than the limit without overflowing the stack', () => {
    expect(jsonValueProblem(nested(33))).toBe('tooDeep')
    expect(jsonValueProblem(nested(100_000))).toBe('tooDeep')
  })
  test('finds lone surrogates in values and keys at any depth', () => {
    expect(jsonValueProblem({ a: [{ b: 'x\ud800' }] })).toBe('loneSurrogate')
    expect(jsonValueProblem({ ['k\udc00']: 1 })).toBe('loneSurrogate')
    expect(jsonValueProblem({ ok: EMOJI })).toBeNull()
  })
})
