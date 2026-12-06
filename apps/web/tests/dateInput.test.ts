// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
//
// What the strict date field does with what people type or paste.
import { describe, expect, test } from 'bun:test'
import { dateOnlyError } from '../src/lib/format'
import { sanitizeDateOnlyInput } from '../src/lib/utils'

describe('sanitizeDateOnlyInput', () => {
  test('inserts dashes while digits are typed', () => {
    expect(sanitizeDateOnlyInput('2')).toBe('2')
    expect(sanitizeDateOnlyInput('2026')).toBe('2026')
    expect(sanitizeDateOnlyInput('20261')).toBe('2026-1')
    expect(sanitizeDateOnlyInput('202612')).toBe('2026-12')
    expect(sanitizeDateOnlyInput('2026120')).toBe('2026-12-0')
    expect(sanitizeDateOnlyInput('20261206')).toBe('2026-12-06')
    expect(sanitizeDateOnlyInput('202612061')).toBe('2026-12-06')
  })

  test('keeps a value that is already yyyy-MM-dd, including while editing it', () => {
    expect(sanitizeDateOnlyInput('2026-12-06')).toBe('2026-12-06')
    expect(sanitizeDateOnlyInput('2026-12-')).toBe('2026-12-')
    expect(sanitizeDateOnlyInput('2026-')).toBe('2026-')
    expect(sanitizeDateOnlyInput(' 2026-12-06 ')).toBe('2026-12-06')
    expect(sanitizeDateOnlyInput('')).toBe('')
  })

  test('does not re-mask other formats into a misleading value', () => {
    for (const typed of ['12/06/2026', '06/12/2026', '12-06-2026', '2026/12/06', '6 Dec 2026']) {
      const out = sanitizeDateOnlyInput(typed)
      expect(out).toBe(typed)
      expect(out).not.toBe('1206-20-26')
    }
  })

  test('a US-style date gets the format message, not a calendar-date message', () => {
    const out = sanitizeDateOnlyInput('12/06/2026')
    expect(dateOnlyError(out)).toBe('Use the format yyyy-MM-dd.')
  })

  test('typed digits for an impossible date say it is not a real date', () => {
    expect(dateOnlyError(sanitizeDateOnlyInput('20260230'))).toContain('not a real calendar date')
    expect(dateOnlyError(sanitizeDateOnlyInput('20240229'))).toBe('')
  })
})
