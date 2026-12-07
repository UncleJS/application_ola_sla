// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import { fileNameFromDisposition } from '../src/lib/download'

describe('fileNameFromDisposition', () => {
  test('prefers the UTF-8 filename* over the ASCII fallback', () => {
    expect(fileNameFromDisposition(`attachment; filename="Caf_.md"; filename*=UTF-8''Caf%C3%A9-v1.md`, 'x')).toBe('Café-v1.md')
  })
  test('uses the quoted or bare filename when there is no filename*', () => {
    expect(fileNameFromDisposition('attachment; filename="SLA-0001-v2.html"', 'x')).toBe('SLA-0001-v2.html')
    expect(fileNameFromDisposition('attachment; filename=plain.md', 'x')).toBe('plain.md')
  })
  test('drops path parts and control characters, falls back when nothing is left', () => {
    expect(fileNameFromDisposition(`attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd`, 'x')).toBe('passwd')
    expect(fileNameFromDisposition(`attachment; filename*=UTF-8''a%0Ab.md`, 'x')).toBe('ab.md')
    expect(fileNameFromDisposition(`attachment; filename*=UTF-8''%E0%A4%A`, 'fallback.md')).toBe('fallback.md')
    expect(fileNameFromDisposition('attachment; filename=".."', 'fallback.md')).toBe('fallback.md')
    expect(fileNameFromDisposition(null, 'fallback.md')).toBe('fallback.md')
  })
})
