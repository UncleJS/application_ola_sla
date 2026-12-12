// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Helpers for measure results (KPI actuals) and the compliance dashboard:
 * labels, number formatting, the direction select, CSV templates and
 * sparkline geometry. Pure functions, unit-tested in tests/results.test.ts.
 */

import type { ResultStatus } from './types'

/** Version statuses whose results can be read; recording also needs isRecordableVersion. */
export const RECORDABLE_VERSION_STATUSES = ['APPROVED', 'ACTIVE', 'SUPERSEDED', 'RETIRED']

/**
 * Whether a version's measures accept results (mirrors the API): it must have
 * been approved. RETIRED is reachable from DRAFT too, so a retired version
 * qualifies only with an approval date.
 */
export function isRecordableVersion(version: { statusCode: string; approvalDate?: string | null }): boolean {
  if (!RECORDABLE_VERSION_STATUSES.includes(version.statusCode)) return false
  return version.statusCode !== 'RETIRED' || version.approvalDate != null
}

export const RESULT_STATUS_LABELS: Record<ResultStatus, string> = {
  MET: 'Met',
  AT_RISK: 'At risk',
  BREACHED: 'Breached',
  NO_TARGET: 'No target',
}

/** Theme colour (CSS variable) for a result status: text stays foreground, this tints marks and borders. */
export const RESULT_STATUS_COLORS: Record<ResultStatus, string> = {
  MET: 'var(--color-primary)',
  AT_RISK: 'var(--color-warning)',
  BREACHED: 'var(--color-danger)',
  NO_TARGET: 'var(--color-border)',
}

/** Measure form "Better when" select: '' automatic, '1' higher, '0' lower. */
export type DirectionChoice = '' | '1' | '0'

export const DIRECTION_OPTIONS: { value: DirectionChoice; label: string }[] = [
  { value: '', label: 'Automatic' },
  { value: '1', label: 'Higher is better' },
  { value: '0', label: 'Lower is better' },
]

export function directionChoice(value: number | boolean | null | undefined): DirectionChoice {
  if (value == null) return ''
  return value === true || value === 1 ? '1' : '0'
}

export function directionPayload(choice: DirectionChoice): boolean | null {
  return choice === '' ? null : choice === '1'
}

/** A DECIMAL string from the API without trailing fraction zeros: "99.5000" → "99.5", "4.0000" → "4". */
export function trimDecimal(value: string | null | undefined): string {
  if (value == null || value === '') return ''
  if (!value.includes('.')) return value
  return value.replace(/0+$/, '').replace(/\.$/, '')
}

/** A value with its unit symbol: "99.5 %", "4 hrs", or the bare number. */
export function withUnit(value: string | null | undefined, unitSymbol?: string | null): string {
  const text = trimDecimal(value)
  if (!text) return '—'
  return unitSymbol ? `${text} ${unitSymbol}` : text
}

/** Compliance percentage for display: "97.5%", or "—" when nothing was assessed. */
export function formatPct(value: number | null | undefined): string {
  return value == null ? '—' : `${value.toFixed(1).replace(/\.0$/, '')}%`
}

/** Header-only CSV templates for the import dialogs. */
export const MEASURE_CSV_TEMPLATE = 'period_start,period_end,actual_value,notes\n'
export const VERSION_CSV_TEMPLATE = 'measure_name,period_start,period_end,actual_value,notes\n'

/** Largest CSV the API accepts, in characters. */
export const IMPORT_MAX_LENGTH = 1_000_000

// ── Sparkline ────────────────────────────────────────────────────────────────

export type SparkPoint = { x: number; y: number }

export type Sparkline = {
  /** One point per value, in order; null values leave a gap. */
  points: (SparkPoint | null)[]
  /** SVG path ("M x y L x y …"), broken at gaps. */
  path: string
  /** y of the reference line (e.g. the target), when given and finite. */
  referenceY: number | null
}

/**
 * Scale values into a width × height box (y grows downwards, `pad` pixels kept
 * free on every side). The reference value is included in the scale so the
 * target line is always visible. A flat series is drawn through the middle.
 */
export function sparkline(values: (number | null)[], width: number, height: number, reference?: number | null, pad = 2): Sparkline {
  const finite = values.filter((v): v is number => v != null && Number.isFinite(v))
  const ref = reference != null && Number.isFinite(reference) ? reference : null
  const all = ref == null ? finite : [...finite, ref]
  const min = all.length ? Math.min(...all) : 0
  const max = all.length ? Math.max(...all) : 0
  const innerW = Math.max(0, width - 2 * pad)
  const innerH = Math.max(0, height - 2 * pad)
  const scaleY = (v: number) => (max === min ? pad + innerH / 2 : pad + innerH - ((v - min) / (max - min)) * innerH)
  const stepX = values.length > 1 ? innerW / (values.length - 1) : 0
  const round = (n: number) => Math.round(n * 100) / 100
  const points = values.map((v, i) =>
    v != null && Number.isFinite(v) ? { x: round(values.length > 1 ? pad + i * stepX : pad + innerW / 2), y: round(scaleY(v)) } : null,
  )
  let path = ''
  let pen = false
  for (const p of points) {
    if (!p) {
      pen = false
      continue
    }
    path += `${path ? ' ' : ''}${pen ? 'L' : 'M'}${p.x} ${p.y}`
    pen = true
  }
  return { points, path, referenceY: ref == null ? null : round(scaleY(ref)) }
}

/** Read a picked file as text, refusing files over the API's limit. */
export async function readCsvFile(file: File): Promise<string> {
  if (file.size > IMPORT_MAX_LENGTH * 4) throw new Error('The file is too large (at most 1,000,000 characters).')
  const text = await file.text()
  if (text.length > IMPORT_MAX_LENGTH) throw new Error('The file is too large (at most 1,000,000 characters).')
  return text
}
