// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import { acceptAttribute, formatBytes, uploadProblem } from '../src/lib/attachments'

const ALLOWED = ['pdf', 'docx', 'xlsx', 'png', 'jpg', 'jpeg']
const MAX = 20 * 1024 * 1024

describe('formatBytes', () => {
  test('formats binary units', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(45)).toBe('45 B')
    expect(formatBytes(1536)).toBe('1.5 KiB')
    expect(formatBytes(1024)).toBe('1 KiB')
    expect(formatBytes(MAX)).toBe('20 MiB')
    expect(formatBytes(1024 ** 3)).toBe('1 GiB')
  })
  test('dash for unknown', () => {
    expect(formatBytes(null)).toBe('—')
    expect(formatBytes(-1)).toBe('—')
  })
})

describe('acceptAttribute', () => {
  test('joins dotted extensions', () => {
    expect(acceptAttribute(ALLOWED)).toBe('.pdf,.docx,.xlsx,.png,.jpg,.jpeg')
    expect(acceptAttribute([])).toBe('')
  })
})

describe('uploadProblem', () => {
  test('accepts a valid file, any extension case', () => {
    expect(uploadProblem({ name: 'Signed SLA.PDF', size: 100 }, MAX, ALLOWED)).toBeNull()
    expect(uploadProblem({ name: 'a.b.png', size: MAX }, MAX, ALLOWED)).toBeNull()
  })
  test('rejects empty, too large and wrong type', () => {
    expect(uploadProblem({ name: 'a.pdf', size: 0 }, MAX, ALLOWED)).toContain('empty')
    expect(uploadProblem({ name: 'a.pdf', size: MAX + 1 }, MAX, ALLOWED)).toContain('limit')
    expect(uploadProblem({ name: 'a.exe', size: 5 }, MAX, ALLOWED)).toContain('not an allowed type')
    expect(uploadProblem({ name: 'noext', size: 5 }, MAX, ALLOWED)).toContain('not an allowed type')
  })
})
