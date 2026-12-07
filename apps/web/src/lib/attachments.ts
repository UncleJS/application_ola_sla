// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

const UNITS = ['B', 'KiB', 'MiB', 'GiB']

/** Binary size such as `45 B`, `1.5 KiB`, `20 MiB`; one decimal at most, no locale formatting. */
export function formatBytes(bytes: number | null | undefined) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—'
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = unit === 0 ? String(Math.round(value)) : (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '')
  return `${text} ${UNITS[unit]}`
}

/** Value for `<input type="file" accept>`: `.pdf,.docx,...`. */
export function acceptAttribute(allowedExtensions: string[]) {
  return allowedExtensions.map((e) => `.${e.replace(/^\./, '').toLowerCase()}`).join(',')
}

/** Client-side pre-check; the server stays authoritative. Returns a message or null. */
export function uploadProblem(file: { name: string; size: number }, maxSizeBytes: number, allowedExtensions: string[]) {
  if (file.size === 0) return `${file.name} is empty.`
  if (file.size > maxSizeBytes) return `${file.name} is ${formatBytes(file.size)}; the limit is ${formatBytes(maxSizeBytes)}.`
  const dot = file.name.lastIndexOf('.')
  const extension = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : ''
  const allowed = allowedExtensions.map((e) => e.replace(/^\./, '').toLowerCase())
  if (!extension || !allowed.includes(extension)) return `${file.name} is not an allowed type. Allowed: ${allowed.join(', ')}.`
  return null
}
