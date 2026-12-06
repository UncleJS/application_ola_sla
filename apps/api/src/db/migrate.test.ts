// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import { REQUIRED_LOOKUP_CODES } from '@application-ola-sla/db'
import { missingLookupCodes, planEmailNormalization } from './migrate'

describe('planEmailNormalization', () => {
  test('rewrites only rows that are not already canonical', () => {
    expect(
      planEmailNormalization([
        { id: 1, email: 'admin@x.test', active: true },
        { id: 2, email: ' Bob@X.test ', active: true },
        { id: 3, email: 'José@x.test', active: false },
      ]),
    ).toEqual([
      { id: 2, email: 'bob@x.test' },
      { id: 3, email: 'josé@x.test' },
    ])
  })
  test('archived rows may share an address with an active row', () => {
    expect(
      planEmailNormalization([
        { id: 1, email: 'Ann@x.test', active: true },
        { id: 2, email: 'ann@x.test', active: false },
        { id: 3, email: 'ANN@x.test', active: false },
      ]),
    ).toEqual([
      { id: 1, email: 'ann@x.test' },
      { id: 3, email: 'ann@x.test' },
    ])
  })
  test('refuses to merge two active accounts that differ only by case or form, naming them', () => {
    expect(() =>
      planEmailNormalization([
        { id: 4, email: 'Carl@x.test', active: true },
        { id: 9, email: 'carl@x.test', active: true },
      ]),
    ).toThrow(/carl@x\.test \(user_account_id 4, 9\)/)
  })
  test('accented and plain addresses stay separate accounts', () => {
    expect(
      planEmailNormalization([
        { id: 1, email: 'jose@x.test', active: true },
        { id: 2, email: 'josé@x.test', active: true },
      ]),
    ).toEqual([])
  })
  test('the clash error says the fix is made in SQL, because the API will not start', () => {
    expect(() =>
      planEmailNormalization([
        { id: 4, email: 'Carl@x.test', active: true },
        { id: 9, email: 'carl@x.test', active: true },
      ]),
    ).toThrow(/cannot start.*SQL.*phpMyAdmin at http:\/\/127\.0\.0\.1:10205/)
  })
  test('refuses addresses that grow past 255 characters when lower-cased, active or archived', () => {
    // 'İ' (1 code point) lower-cases to 'i' + U+0307 (2 code points).
    const growing = `${'İ'.repeat(130)}@x.test` // 137 code points, 267 once lower-cased
    const fits = `${'İ'.repeat(124)}@x.test` // 131 → 255
    expect(() => planEmailNormalization([{ id: 5, email: growing, active: true }])).toThrow(/longer than 255 characters once lower-cased.*user_account_id 5.*SQL/)
    expect(() => planEmailNormalization([{ id: 6, email: growing, active: false }])).toThrow(/user_account_id 6/)
    expect(planEmailNormalization([{ id: 7, email: fits, active: true }])).toEqual([{ id: 7, email: fits.toLowerCase() }])
  })
  test('reports clashes and over-long addresses together', () => {
    expect(() =>
      planEmailNormalization([
        { id: 1, email: 'A@x.test', active: true },
        { id: 2, email: 'a@x.test', active: true },
        { id: 3, email: `${'İ'.repeat(130)}@x.test`, active: true },
      ]),
    ).toThrow(/user_account_id 1, 2.*user_account_id 3/)
  })
})

describe('missingLookupCodes', () => {
  const complete = () => new Map(REQUIRED_LOOKUP_CODES.map(({ table, codes }) => [table, new Set(codes)]))

  test('the required set covers the workflow, RACI, type and format codes', () => {
    const byTable = Object.fromEntries(REQUIRED_LOOKUP_CODES.map(({ table, codes }) => [table, codes]))
    expect(byTable.agreement_status).toContain('DRAFT')
    expect(byTable.raci_role).toEqual(['R', 'A', 'C', 'I'])
    expect(byTable.agreement_type).toEqual(['SLA', 'OLA'])
    expect(byTable.document_format).toContain('MARKDOWN')
    expect(byTable.approval_status).toContain('PENDING')
  })
  test('nothing is missing on a complete install', () => {
    expect(missingLookupCodes(complete())).toEqual([])
  })
  test('names each missing code with its table', () => {
    const present = complete()
    present.set('agreement_status', new Set(['UNDER_REVIEW', 'APPROVED', 'ACTIVE', 'REJECTED', 'RETIRED', 'SUPERSEDED']))
    present.delete('raci_role')
    expect(missingLookupCodes(present)).toEqual(['agreement_status.status_code: DRAFT', 'raci_role.role_code: R, A, C, I'])
  })
  test('codes are compared exactly', () => {
    const present = complete()
    present.set('raci_role', new Set(['r', 'A', 'C', 'I']))
    expect(missingLookupCodes(present)).toEqual(['raci_role.role_code: R'])
  })
})
