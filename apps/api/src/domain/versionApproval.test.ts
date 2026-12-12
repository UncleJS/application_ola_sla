// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { wasApproved } from './versionApproval'

describe('wasApproved', () => {
  test('approved, active and superseded versions count as approved', () => {
    for (const status of ['APPROVED', 'ACTIVE', 'SUPERSEDED']) {
      expect(wasApproved(status, new Date('2026-01-02T03:04:05Z'))).toBe(true)
      expect(wasApproved(status, null)).toBe(true)
    }
  })

  test('a retired version counts only with an approval date', () => {
    expect(wasApproved('RETIRED', new Date('2026-01-02T03:04:05Z'))).toBe(true)
    expect(wasApproved('RETIRED', '2026-01-02T03:04:05Z')).toBe(true)
    expect(wasApproved('RETIRED', null)).toBe(false)
    expect(wasApproved('RETIRED', undefined)).toBe(false)
  })

  test('draft, in-review, rejected and unknown statuses never count', () => {
    for (const status of ['DRAFT', 'UNDER_REVIEW', 'REJECTED', '', 'retired', 'APPROVED ']) {
      expect(wasApproved(status, new Date('2026-01-02T03:04:05Z'))).toBe(false)
    }
  })
})
