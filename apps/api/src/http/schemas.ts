// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { ISO_DATE_PATTERN, MAX_INT_ID, PASSWORD_MAX_LENGTH, TEXT_MAX_LENGTH } from '../lib/validation'

// ── Request schemas ───────────────────────────────────────────────────────────

// Integers only: t.Integer still coerces numeric strings ("2" → 2) but
// rejects fractions such as 1.5, which MariaDB would otherwise round.
export const Id = t.Integer({ minimum: 1, maximum: MAX_INT_ID })
export const OptId = t.Optional(t.Nullable(Id))
export const Name = (maxLength: number) => t.String({ minLength: 1, maxLength })
export const OptStr = (maxLength: number) => t.Optional(t.Nullable(t.String({ maxLength })))
export const OptText = OptStr(TEXT_MAX_LENGTH)
/** LONGTEXT document bodies: capped well below the column limit. */
export const DOCUMENT_MAX_LENGTH = 1_000_000
export const OptDate = t.Optional(t.Nullable(t.String({ pattern: ISO_DATE_PATTERN, maxLength: 10 })))
export const OptDecimal = t.Optional(t.Nullable(t.Union([t.Number(), t.String({ maxLength: 40 })])))
// Full policy (12+ chars, a letter and a digit) is checked by assertPasswordPolicy → 422.
export const Password = t.String({ minLength: 1, maxLength: PASSWORD_MAX_LENGTH })
// Optional: archive calls may send no body at all (even with a JSON content type).
export const ArchiveBody = t.Optional(t.Object({ reason: OptStr(255) }))
export const Pagination = t.Object({ limit: t.Optional(t.Integer()), offset: t.Optional(t.Integer()) })
export const RaciRoleCode = t.Union([t.Literal('R'), t.Literal('A'), t.Literal('C'), t.Literal('I')])
export const DocumentFormatCode = t.Union([t.Literal('MARKDOWN'), t.Literal('HTML'), t.Literal('TEXT')])

export const RaciAssignment = t.Object({
  roleCode: RaciRoleCode,
  internalTeamId: OptId,
  clientId: OptId,
  supplierId: OptId,
  notes: OptText,
})

export const PartyLink = t.Object({
  partyType: t.Union([t.Literal('CLIENT'), t.Literal('SUPPLIER'), t.Literal('TEAM')]),
  roleLabel: Name(100),
  clientId: OptId,
  internalTeamId: OptId,
  supplierId: OptId,
  notes: OptText,
})

export const VersionContentFields = {
  versionTitle: Name(255),
  summaryOfChanges: OptText,
  documentBody: OptStr(DOCUMENT_MAX_LENGTH),
  documentFormatCode: t.Optional(DocumentFormatCode),
  effectiveFrom: OptDate,
  reviewDueDate: OptDate,
  ownerTeamId: OptId,
  serviceIds: t.Optional(t.Array(Id, { maxItems: 500 })),
  partyLinks: t.Optional(t.Array(PartyLink, { maxItems: 200 })),
}

export const MeasureBody = t.Object({
  measureCategoryId: OptId,
  measureName: Name(255),
  measureDescription: OptText,
  measurementUnitId: OptId,
  targetValue: OptDecimal,
  thresholdValue: OptDecimal,
  formula: OptText,
  measurementSource: OptText,
  measurementFrequencyId: OptId,
  reportingPeriod: OptStr(100),
  sortOrder: t.Optional(t.Integer({ minimum: -1_000_000, maximum: 1_000_000 })),
})

export type MeasureInput = typeof MeasureBody.static
