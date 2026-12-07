// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, test } from 'bun:test'
import type { AuthUser } from '../auth/guard'
import { HttpError } from '../lib/errors'
import { assertAgreementPermission, assertCanMutateAgreement, type LockedAgreement } from './locking'

function statusOf(fn: () => unknown): number | undefined {
  try {
    fn()
  } catch (error) {
    return error instanceof HttpError ? error.statusCode : -1
  }
  return undefined
}

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  userAccountId: 10,
  fullName: 'U',
  emailAddress: 'u@example.test',
  isAdmin: false,
  internalTeamId: 5,
  ...over,
})

const agreementRow = (over: Partial<LockedAgreement> = {}): LockedAgreement => ({
  agreementId: 1,
  owningTeamId: 5,
  createdByUserId: 99,
  currentVersionId: 1,
  archivedAt: null,
  ...over,
})

describe('assertAgreementPermission', () => {
  test('admins and owning-team members pass, whether or not the agreement is archived', () => {
    const archived = new Date('2026-12-07T10:00:00Z')
    for (const archivedAt of [null, archived]) {
      expect(statusOf(() => assertAgreementPermission(user({ isAdmin: true, internalTeamId: null }), agreementRow({ archivedAt })))).toBeUndefined()
      expect(statusOf(() => assertAgreementPermission(user(), agreementRow({ archivedAt })))).toBeUndefined()
    }
  })
  test('other teams and team-less users get 403', () => {
    expect(statusOf(() => assertAgreementPermission(user({ internalTeamId: 6 }), agreementRow()))).toBe(403)
    expect(statusOf(() => assertAgreementPermission(user({ internalTeamId: null }), agreementRow()))).toBe(403)
  })
  test('without an owning team only the creator passes', () => {
    expect(statusOf(() => assertAgreementPermission(user({ userAccountId: 99 }), agreementRow({ owningTeamId: null })))).toBeUndefined()
    expect(statusOf(() => assertAgreementPermission(user(), agreementRow({ owningTeamId: null })))).toBe(403)
  })
})

describe('assertCanMutateAgreement', () => {
  test('an archived agreement is read-only (409), even for admins', () => {
    const archivedAt = new Date('2026-12-07T10:00:00Z')
    expect(statusOf(() => assertCanMutateAgreement(user({ isAdmin: true }), agreementRow({ archivedAt })))).toBe(409)
    expect(statusOf(() => assertCanMutateAgreement(user(), agreementRow({ archivedAt })))).toBe(409)
  })
  test('an active agreement defers to the permission check', () => {
    expect(statusOf(() => assertCanMutateAgreement(user(), agreementRow()))).toBeUndefined()
    expect(statusOf(() => assertCanMutateAgreement(user({ internalTeamId: 6 }), agreementRow()))).toBe(403)
  })
})
