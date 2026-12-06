// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Join class names and let later Tailwind utilities override earlier conflicting ones. */
export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values))
}

/**
 * Help typing build up a 'yyyy-MM-dd' value: bare digits get dashes inserted, and a value
 * already shaped like yyyy-MM-dd is kept. Anything else (e.g. '12/06/2026' or '12-06-2026')
 * is left as typed, so the validator can say "Use the format yyyy-MM-dd." instead of the
 * digits being re-masked into a misleading value like '1206-20-26'.
 */
export function sanitizeDateOnlyInput(raw: string) {
  const value = raw.trim()
  if (/^\d*$/.test(value)) {
    const digits = value.slice(0, 8)
    if (digits.length <= 4) return digits
    if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
  }
  return value
}
