// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { FormatRegistry } from 'elysia/type-system'
import { EMAIL_MAX_LENGTH, emailProblem, textProblem, type TextRule } from '../lib/text'
import { ISO_DATE_PATTERN, MAX_INT_ID, PASSWORD_MAX_LENGTH, TEXT_MAX_BYTES, TEXT_MAX_LENGTH } from '../lib/validation'

// ── Request schemas ───────────────────────────────────────────────────────────

// Integers only: t.Integer still coerces numeric strings ("2" → 2) but
// rejects fractions such as 1.5, which MariaDB would otherwise round.
export const Id = t.Integer({ minimum: 1, maximum: MAX_INT_ID })
export const OptId = t.Optional(t.Nullable(Id))

// ── Text rules ────────────────────────────────────────────────────────────────
//
// TypeBox's minLength/maxLength count UTF-16 units, but MariaDB VARCHAR(n)
// counts characters (code points) and TEXT counts bytes. Every request string
// therefore goes through a registered format that:
//   - rejects unpaired UTF-16 surrogates (they cannot be stored as utf8mb4),
//   - counts length in code points (255 emoji fit a VARCHAR(255)),
//   - rejects whitespace-only values when the field is required,
//   - caps TEXT fields at 65535 UTF-8 bytes.
// maxLength stays on the schema as a cheap UTF-16 upper bound (2 units per
// code point), so oversized values fail before the format check runs.

function textFormat(rule: TextRule): string {
  const parts = [`${rule.min > 0 ? `${rule.min}-` : 'up to '}${rule.max} characters`]
  if (rule.min > 0) parts.push('not blank')
  if (rule.maxBytes > 0) parts.push(`at most ${rule.maxBytes} UTF-8 bytes`)
  const name = `text (${parts.join(', ')}, valid Unicode)`
  if (!FormatRegistry.Has(name)) FormatRegistry.Set(name, (value) => textProblem(value, rule) === null)
  return name
}

/** E-mail format: the text rules, plus the 255-character limit after normalisation. */
function emailFormat(): string {
  const name = `e-mail (1-${EMAIL_MAX_LENGTH} characters after trimming and lower-casing, not blank, valid Unicode)`
  if (!FormatRegistry.Has(name)) FormatRegistry.Set(name, (value) => emailProblem(value) === null)
  return name
}

/** Required text: 1..max code points, not blank. */
export const Name = (max: number) => t.String({ format: textFormat({ min: 1, max, maxBytes: 0 }), minLength: 1, maxLength: max * 2 })
/** Optional, nullable text of at most max code points (and maxBytes UTF-8 bytes when given). */
export const OptStr = (max: number, maxBytes = 0) =>
  t.Optional(t.Nullable(t.String({ format: textFormat({ min: 0, max, maxBytes }), maxLength: max * 2 })))
/** Optional TEXT column value: at most 65535 UTF-8 bytes. */
export const OptText = OptStr(TEXT_MAX_LENGTH, TEXT_MAX_BYTES)
/** LONGTEXT document bodies: capped (in characters) well below the column limit. */
export const DOCUMENT_MAX_LENGTH = 1_000_000

/**
 * Largest request body the API accepts (Content-Length), in bytes: a
 * 1,000,000-character document of 4-byte characters plus 1 MiB for the other
 * fields. Anything larger is 413.
 */
export const MAX_REQUEST_BODY_BYTES = DOCUMENT_MAX_LENGTH * 4 + 1024 * 1024
export const OptDate = t.Optional(t.Nullable(t.String({ pattern: ISO_DATE_PATTERN, maxLength: 10 })))
export const OptDecimal = t.Optional(t.Nullable(t.Union([t.Number(), t.String({ maxLength: 40 })])))
// Full policy (12+ chars, a letter and a digit) is checked by assertPasswordPolicy → 422.
export const Password = t.String({ format: textFormat({ min: 1, max: PASSWORD_MAX_LENGTH, maxBytes: 0 }), minLength: 1, maxLength: PASSWORD_MAX_LENGTH * 2 })
/** E-mail address (normalised by the route before it is stored or looked up). */
export const Email = t.String({ format: emailFormat(), minLength: 1, maxLength: EMAIL_MAX_LENGTH * 2 })
// Optional: archive calls may send no body at all (even with a JSON content type).
export const ArchiveBody = t.Optional(t.Object({ reason: OptStr(255) }))
/** limit/offset query values: plain decimal digits only (no 0x10, 1e3, -1 or 1.5). */
const DigitsParam = t.Optional(t.String({ pattern: '^[0-9]*$', maxLength: 20 }))
export const Pagination = t.Object({ limit: DigitsParam, offset: DigitsParam })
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
  /** null or omitted on create: automatic (from the threshold's side of the target). */
  higherIsBetter: t.Optional(t.Nullable(t.Boolean())),
  formula: OptText,
  measurementSource: OptText,
  measurementFrequencyId: OptId,
  reportingPeriod: OptStr(100),
  sortOrder: t.Optional(t.Integer({ minimum: -1_000_000, maximum: 1_000_000 })),
})

export type MeasureInput = typeof MeasureBody.static
