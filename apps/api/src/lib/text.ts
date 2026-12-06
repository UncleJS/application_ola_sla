// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Pure string helpers for input validation.
 *
 * JavaScript strings are UTF-16, MariaDB counts VARCHAR lengths in characters
 * (code points) and TEXT sizes in bytes (utf8mb4). These helpers measure a
 * string the way the database will.
 */

/** True when the string holds an unpaired UTF-16 surrogate (not valid Unicode). */
export function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++
        continue
      }
      return true
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return true
  }
  return false
}

/** Number of Unicode code points (what VARCHAR(n) counts in utf8mb4). */
export function codePointLength(value: string): number {
  let count = 0
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i++
    }
    count++
  }
  return count
}

/** UTF-8 byte length (what a TEXT column's 65535-byte limit counts). */
export function utf8ByteLength(value: string): number {
  let bytes = 0
  for (let i = 0; i < value.length; i++) {
    const unit = value.charCodeAt(i)
    if (unit < 0x80) bytes += 1
    else if (unit < 0x800) bytes += 2
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

/** True when the string is empty or only whitespace. */
export function isBlank(value: string): boolean {
  return !/\S/u.test(value)
}

export type TextRule = {
  /** Minimum code points; 1 or more also rejects whitespace-only values. */
  min: number
  /** Maximum code points. */
  max: number
  /** Maximum UTF-8 bytes (TEXT columns), or 0 for no byte limit. */
  maxBytes: number
}

/** Why a string breaks the rule, or null when it is acceptable. */
export function textProblem(value: string, rule: TextRule): string | null {
  if (hasLoneSurrogate(value)) return 'contains an unpaired UTF-16 surrogate (not valid Unicode)'
  const length = codePointLength(value)
  if (length < rule.min) return `must be at least ${rule.min} character${rule.min === 1 ? '' : 's'} long`
  if (rule.min > 0 && isBlank(value)) return 'must not be blank'
  if (length > rule.max) return `must be at most ${rule.max} characters long`
  if (rule.maxBytes > 0 && utf8ByteLength(value) > rule.maxBytes) return `must be at most ${rule.maxBytes} bytes in UTF-8`
  return null
}

/**
 * Canonical form of an e-mail address for storage and lookup: trimmed,
 * Unicode NFC and lower-case. Accents are kept: "josé@x" and "jose@x" are
 * different addresses.
 */
export function normalizeEmail(value: string): string {
  return value.trim().normalize('NFC').toLowerCase()
}

/** Longest stored e-mail address (VARCHAR(255), counted in code points). */
export const EMAIL_MAX_LENGTH = 255

/**
 * Why an e-mail address cannot be stored, or null. The limit applies to the
 * canonical form: lower-casing can lengthen a string (e.g. 'İ' becomes
 * 'i' + U+0307), so a 255-character input can exceed the column.
 */
export function emailProblem(value: string): string | null {
  const raw = textProblem(value, { min: 1, max: EMAIL_MAX_LENGTH, maxBytes: 0 })
  if (raw) return raw
  if (codePointLength(normalizeEmail(value)) > EMAIL_MAX_LENGTH) {
    return `must be at most ${EMAIL_MAX_LENGTH} characters long once lower-cased`
  }
  return null
}

/**
 * Key for the per-account login backoff. Folds case, accents and surrounding
 * whitespace, so look-alike variants of one address share a single budget.
 * It is deliberately coarser than normalizeEmail: a shared budget can only
 * make throttling stricter, never let an attacker spread guesses.
 */
export function emailThrottleKey(value: string): string {
  return normalizeEmail(value).normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')
}

/** Most significant digits a double holds exactly for any decimal input. */
export const SAFE_DECIMAL_DIGITS = 15

/**
 * True when a JSON number can stand for the decimal the client wrote: finite
 * and printed by JavaScript with at most 15 significant digits. A number with
 * 16-17 digits (e.g. 12345678901234.5678 parsed as 12345678901234.568) may
 * already have been rounded by JSON.parse.
 */
export function isExactDecimalNumber(value: number): boolean {
  if (!Number.isFinite(value)) return false
  const text = String(Math.abs(value))
  if (/e/i.test(text)) return false
  const digits = text.replace('.', '').replace(/^0+/, '')
  return digits.length <= SAFE_DECIMAL_DIGITS
}

/** Deepest nesting of arrays/objects accepted in a request body. */
export const MAX_JSON_DEPTH = 32

export type JsonValueProblem = 'tooDeep' | 'loneSurrogate'

/**
 * Walk a parsed JSON value without recursion (so hostile nesting cannot
 * overflow the stack) and report the first problem: nesting deeper than
 * maxDepth, or a string (value or key) holding an unpaired surrogate.
 */
export function jsonValueProblem(value: unknown, maxDepth = MAX_JSON_DEPTH): JsonValueProblem | null {
  const stack: Array<[unknown, number]> = [[value, 0]]
  while (stack.length > 0) {
    const [current, depth] = stack.pop() as [unknown, number]
    if (typeof current === 'string') {
      if (hasLoneSurrogate(current)) return 'loneSurrogate'
      continue
    }
    if (current === null || typeof current !== 'object') continue
    if (depth >= maxDepth) return 'tooDeep'
    if (Array.isArray(current)) {
      for (const item of current) stack.push([item, depth + 1])
    } else {
      for (const [key, item] of Object.entries(current)) {
        if (hasLoneSurrogate(key)) return 'loneSurrogate'
        stack.push([item, depth + 1])
      }
    }
  }
  return null
}
