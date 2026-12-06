// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { HttpError } from './errors'
import { SAFE_DECIMAL_DIGITS, isExactDecimalNumber } from './text'

/** Longest value a MariaDB TEXT column can hold: 65535 bytes (and so at most 65535 characters). */
export const TEXT_MAX_LENGTH = 65535
export const TEXT_MAX_BYTES = 65535

/** Strict `yyyy-MM-dd` matcher. */
export const ISO_DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$'

/** True when value is exactly `yyyy-MM-dd` and names a real calendar date. */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day <= daysInMonth
}

/** Throw 422 unless value is null/undefined or a valid `yyyy-MM-dd` date. */
export function assertOptionalIsoDate(value: string | null | undefined, field: string): void {
  if (value === null || value === undefined) return
  if (!isValidIsoDate(value)) {
    throw new HttpError(422, `${field} must be a valid date in yyyy-MM-dd format.`)
  }
}

/**
 * Validate and normalise a decimal input (number or numeric string) for a
 * DECIMAL(precision, scale) column. Returns the canonical string for storage,
 * null for null/empty input, or throws 422.
 */
export function parseDecimal(
  value: number | string | null | undefined,
  field: string,
  precision = 18,
  scale = 4,
): string | null {
  if (value === null || value === undefined) return null
  const text = typeof value === 'number' ? String(value) : value.trim()
  if (text === '') return null
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new HttpError(422, `${field} must be a finite number.`)
  }
  if (typeof value === 'number' && !isExactDecimalNumber(value)) {
    throw new HttpError(
      422,
      `${field} has more than ${SAFE_DECIMAL_DIGITS} significant digits as a JSON number; send it as a string (e.g. "12345678901234.5678").`,
    )
  }
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) {
    throw new HttpError(422, `${field} must be a number.`)
  }
  const sign = match[1] === '-' ? '-' : ''
  const intPart = match[2].replace(/^0+(?=\d)/, '')
  const fracPart = (match[3] ?? '').replace(/0+$/, '')
  if (fracPart.length > scale) {
    throw new HttpError(422, `${field} allows at most ${scale} decimal places.`)
  }
  if (intPart.length > precision - scale) {
    throw new HttpError(422, `${field} is out of range.`)
  }
  const normalised = fracPart ? `${intPart}.${fracPart}` : intPart
  return normalised === '0' ? '0' : `${sign}${normalised}`
}

/**
 * Validate the approver list for a submit-for-review: de-duplicate, reject the
 * submitter, and require every id to be an existing, non-archived user.
 * Returns the de-duplicated ids in their original order.
 */
export function validateApproverIds(
  approverUserIds: readonly number[],
  submitterUserId: number,
  activeUserIds: ReadonlySet<number>,
): number[] {
  const unique = [...new Set(approverUserIds)]
  if (unique.length === 0) {
    throw new HttpError(422, 'At least one approver is required to submit a version for review.')
  }
  if (unique.includes(submitterUserId)) {
    throw new HttpError(422, 'The submitter cannot approve their own submission.')
  }
  const unknown = unique.filter((id) => !activeUserIds.has(id))
  if (unknown.length > 0) {
    throw new HttpError(422, `Approvers must be existing active users (invalid: ${unknown.join(', ')}).`)
  }
  return unique
}

/** Next version number: one more than the highest existing number (1 when none). */
export function nextVersionNumber(existing: readonly (number | null | undefined)[]): number {
  let max = 0
  for (const value of existing) {
    if (typeof value === 'number' && Number.isFinite(value) && value > max) max = value
  }
  return max + 1
}

/** Room reserved at the end of a generated code for a `-N` collision suffix. */
export const SLUG_SUFFIX_RESERVE = 6

/**
 * Convert a string to a URL-safe slug no longer than maxLength minus the room
 * for a `-N` collision suffix, so the final code always fits its column.
 */
export function toSlug(str: string, maxLength = 100): string {
  const budget = Math.max(1, maxLength - SLUG_SUFFIX_RESERVE)
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, budget)
    .replace(/-+$/g, '')
}

/** Pick `base`, or `base-N` for the smallest N >= 2 that is not already used. */
export function pickUniqueCode(base: string, used: ReadonlySet<string>): string {
  if (!used.has(base)) return base
  let n = 2
  while (used.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/**
 * Parse an optional integer query parameter. Returns the fallback when absent,
 * otherwise throws 422 unless it is an integer within [min, max].
 */
export function parseIntParam(value: unknown, fallback: number, min: number, max: number, field: string): number {
  if (value === undefined || value === null || value === '') return fallback
  // Plain decimal digits only: Number() would also accept "0x10", "1e3", " 7" and "".
  const n = typeof value === 'number' ? value : /^\d{1,16}$/.test(String(value)) ? Number(value) : Number.NaN
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(422, `${field} must be an integer between ${min} and ${max}.`)
  }
  return n
}

/** Largest value of a signed INT column. */
export const MAX_INT_ID = 2_147_483_647

/** Parse a path id. Anything that is not a positive INT id is a 404. */
export function parseId(value: unknown): number {
  const text = String(value ?? '')
  if (!/^\d{1,10}$/.test(text)) throw new HttpError(404, 'Not found.')
  const n = Number(text)
  if (n < 1 || n > MAX_INT_ID) throw new HttpError(404, 'Not found.')
  return n
}

/**
 * Describe why a JWT signing secret is unacceptable, or null when it is fine.
 * Requires at least 32 bytes and rejects the `change_me` placeholder.
 */
export function jwtSecretProblem(secret: string | undefined | null): string | null {
  if (!secret) return 'JWT_SECRET environment variable is required. Set it in the repo-local .env file.'
  if (/change_me/i.test(secret)) {
    return 'JWT_SECRET still contains the "change_me" placeholder. Generate a real secret (e.g. openssl rand -base64 48).'
  }
  if (new TextEncoder().encode(secret).length < 32) {
    return 'JWT_SECRET must be at least 32 bytes long.'
  }
  return null
}

export const PASSWORD_MIN_LENGTH = 12
export const PASSWORD_MAX_LENGTH = 1024

/**
 * Password policy for new and changed passwords (same rule as the web UI):
 * at least 12 characters, with at least one letter and one digit.
 */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`
  if (password.length > PASSWORD_MAX_LENGTH) return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`
  if (!/\p{L}/u.test(password) || !/\p{Nd}/u.test(password)) return 'Password must contain at least one letter and one digit.'
  return null
}

/** Throw 422 when the password does not meet the policy. */
export function assertPasswordPolicy(password: string) {
  const problem = passwordProblem(password)
  if (problem) throw new HttpError(422, problem)
}
