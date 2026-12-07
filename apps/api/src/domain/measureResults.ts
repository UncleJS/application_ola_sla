// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * KPI actuals: how a measured value is judged against its measure, and the
 * parsing and checking of results entered by hand or imported from CSV.
 * Everything here is pure; the routes do the locking and writing.
 */

import { HttpError } from '../lib/errors'
import { hasLoneSurrogate } from '../lib/text'
import { isValidIsoDate, parseDecimal } from '../lib/validation'

export type ResultStatus = 'MET' | 'AT_RISK' | 'BREACHED' | 'NO_TARGET'
export const RESULT_STATUSES: readonly ResultStatus[] = ['MET', 'AT_RISK', 'BREACHED', 'NO_TARGET']

/** Period dates outside this window are almost certainly typos. */
export const PERIOD_DATE_MIN = '2000-01-01'
export const PERIOD_DATE_MAX = '2999-12-31'
export const RESULT_NOTES_MAX = 1000
/** Rows one CSV import may hold (data rows, not counting the header). */
export const IMPORT_MAX_ROWS = 2000
/** Characters one CSV import may hold. */
export const IMPORT_MAX_LENGTH = 1_000_000

/** What judging a result needs from its measure (DECIMAL values as strings). */
export type MeasureTarget = {
  targetValue: string | null
  thresholdValue: string | null
  /** null = automatic (see higherIsBetter). */
  higherIsBetter: boolean | number | null
}

/** Normalised decimal text, as parseDecimal returns it ('-1.5', '0', '12'). */
function decimalParts(value: string): { negative: boolean; int: string; frac: string } {
  const text = value.trim()
  const negative = text.startsWith('-')
  const [int, frac = ''] = text.replace(/^[+-]/, '').split('.')
  return { negative, int: int.replace(/^0+(?=\d)/, ''), frac: frac.replace(/0+$/, '') }
}

/**
 * Compare two decimal strings exactly (DECIMAL(18,4) has more digits than a
 * double holds). Returns -1, 0 or 1.
 */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const x = decimalParts(a)
  const y = decimalParts(b)
  const xZero = /^0*$/.test(x.int) && x.frac === ''
  const yZero = /^0*$/.test(y.int) && y.frac === ''
  const xNeg = x.negative && !xZero
  const yNeg = y.negative && !yZero
  if (xNeg !== yNeg) return xNeg ? -1 : 1
  let magnitude: -1 | 0 | 1
  if (x.int.length !== y.int.length) magnitude = x.int.length < y.int.length ? -1 : 1
  else {
    const width = Math.max(x.frac.length, y.frac.length)
    const xs = x.int + x.frac.padEnd(width, '0')
    const ys = y.int + y.frac.padEnd(width, '0')
    magnitude = xs === ys ? 0 : xs < ys ? -1 : 1
  }
  return (xNeg ? -magnitude : magnitude) as -1 | 0 | 1
}

/**
 * Whether higher values are better for the measure. An explicit setting wins.
 * Otherwise the threshold tells: below the target means higher is better
 * (e.g. availability 99.9 %, at risk from 99.5 %), above it means lower is
 * better (e.g. response 4 h, at risk up to 8 h). Without one, higher is better.
 */
export function higherIsBetter(measure: MeasureTarget): boolean {
  if (measure.higherIsBetter != null) return Boolean(Number(measure.higherIsBetter))
  const { targetValue, thresholdValue } = measure
  if (targetValue != null && thresholdValue != null) {
    const side = compareDecimal(thresholdValue, targetValue)
    if (side !== 0) return side < 0
  }
  return true
}

/**
 * MET when the actual reaches the target; AT_RISK when it misses the target
 * but reaches the threshold (only when the threshold lies on the worse side of
 * the target); otherwise BREACHED. NO_TARGET when the measure has no target.
 */
export function resultStatus(actual: string, measure: MeasureTarget): ResultStatus {
  if (measure.targetValue == null) return 'NO_TARGET'
  const sign = higherIsBetter(measure) ? 1 : -1
  // Positive when `a` is better than `b`.
  const better = (a: string, b: string) => sign * compareDecimal(a, b)
  if (better(actual, measure.targetValue) >= 0) return 'MET'
  const threshold = measure.thresholdValue
  if (threshold != null && better(threshold, measure.targetValue) < 0 && better(actual, threshold) >= 0) return 'AT_RISK'
  return 'BREACHED'
}

/** Inclusive date ranges (yyyy-MM-dd) overlap. */
export function periodsOverlap(a: { periodStart: string; periodEnd: string }, b: { periodStart: string; periodEnd: string }) {
  return a.periodStart <= b.periodEnd && b.periodStart <= a.periodEnd
}

const codePoints = (text: string) => [...text].length

export type ResultInput = { periodStart: unknown; periodEnd: unknown; actualValue: unknown; notes?: unknown }
export type CleanResult = { periodStart: string; periodEnd: string; actualValue: string; notes: string | null }

/**
 * Check one result's values. Returns the cleaned values, or the problems
 * found (field names as the CSV header spells them when `csv` is set).
 */
export function checkResult(input: ResultInput, today: string, csv = false): { value: CleanResult } | { problems: string[] } {
  const name = (field: 'periodStart' | 'periodEnd' | 'actualValue' | 'notes') =>
    csv ? field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : field
  const problems: string[] = []
  const date = (value: unknown, field: 'periodStart' | 'periodEnd') => {
    const text = typeof value === 'string' ? value.trim() : value
    if (!isValidIsoDate(text)) {
      problems.push(`${name(field)} must be a valid date in yyyy-MM-dd format.`)
      return null
    }
    if (text < PERIOD_DATE_MIN || text > PERIOD_DATE_MAX) {
      problems.push(`${name(field)} must be between ${PERIOD_DATE_MIN} and ${PERIOD_DATE_MAX}.`)
      return null
    }
    return text
  }
  const periodStart = date(input.periodStart, 'periodStart')
  const periodEnd = date(input.periodEnd, 'periodEnd')
  if (periodStart && periodEnd && periodEnd < periodStart) problems.push(`${name('periodEnd')} must not be before ${name('periodStart')}.`)
  if (periodStart && periodStart > today) problems.push(`${name('periodStart')} must not be in the future (today is ${today} UTC).`)

  let actualValue: string | null = null
  const raw = input.actualValue
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) problems.push(`${name('actualValue')} is required.`)
  else if (typeof raw !== 'string' && typeof raw !== 'number') problems.push(`${name('actualValue')} must be a number.`)
  else {
    try {
      actualValue = parseDecimal(raw, name('actualValue'))
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      problems.push(error.message)
    }
  }

  let notes: string | null = null
  if (input.notes != null) {
    if (typeof input.notes !== 'string') problems.push(`${name('notes')} must be text.`)
    else {
      notes = input.notes.trim() || null
      if (notes && hasLoneSurrogate(notes)) problems.push(`${name('notes')} is not valid Unicode text.`)
      else if (notes && codePoints(notes) > RESULT_NOTES_MAX) problems.push(`${name('notes')} allows at most ${RESULT_NOTES_MAX} characters.`)
    }
  }
  if (problems.length > 0 || !periodStart || !periodEnd || actualValue == null) return { problems }
  return { value: { periodStart, periodEnd, actualValue, notes } }
}

// ── CSV ─────────────────────────────────────────────────────────────────────

export type CsvRecord = { line: number; fields: string[] }

/**
 * Parse CSV text (RFC 4180: comma separated, double quotes, "" inside quotes,
 * CRLF or LF line ends). A leading byte order mark and blank lines are
 * skipped. Each record carries the line it starts on.
 */
export function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = []
  let fields: string[] = []
  let field = ''
  let quoted = false
  let line = 1
  let recordLine = 1
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const endRecord = () => {
    fields.push(field)
    if (!(fields.length === 1 && fields[0].trim() === '')) records.push({ line: recordLine, fields })
    fields = []
    field = ''
  }
  for (; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else {
        if (c === '\n') line++
        field += c
      }
      continue
    }
    if (c === '"' && field.trim() === '') {
      field = ''
      quoted = true
    } else if (c === ',') {
      fields.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endRecord()
      line++
      recordLine = line
    } else field += c
  }
  if (quoted) throw new HttpError(422, `Line ${recordLine}: a quoted value is not closed.`)
  if (field !== '' || fields.length > 0) endRecord()
  return records
}

export type ImportColumn = 'measure_name' | 'period_start' | 'period_end' | 'actual_value' | 'notes'

/**
 * Map header names to columns: case, spaces and dashes are ignored ("Period start" is period_start).
 * Empty cells at the end of the header (spreadsheets often save a trailing comma) are ignored.
 */
export function readHeader(header: string[], withMeasureName: boolean): Map<ImportColumn, number> {
  const allowed: ImportColumn[] = withMeasureName
    ? ['measure_name', 'period_start', 'period_end', 'actual_value', 'notes']
    : ['period_start', 'period_end', 'actual_value', 'notes']
  const columns = new Map<ImportColumn, number>()
  const named = namedWidth(header)
  header.slice(0, named).forEach((raw, index) => {
    if (raw.trim() === '') throw new HttpError(422, `Column ${index + 1} of the header has no name.`)
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_') as ImportColumn
    if (!allowed.includes(key)) throw new HttpError(422, `Unknown column "${raw.trim()}". The columns are: ${allowed.join(', ')}.`)
    if (columns.has(key)) throw new HttpError(422, `The column ${key} appears twice.`)
    columns.set(key, index)
  })
  const missing = allowed.filter((c) => c !== 'notes' && !columns.has(c))
  if (missing.length) throw new HttpError(422, `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`)
  return columns
}

/** Header cells up to the last non-empty one. */
export function namedWidth(header: string[]): number {
  let width = header.length
  while (width > 0 && header[width - 1].trim() === '') width--
  return width
}

/**
 * An active result already stored for a measure, or for a measure with the same
 * name on another version of the agreement (then `versionNumber` says which).
 */
export type ExistingPeriod = { periodStart: string; periodEnd: string; versionNumber?: number | null }

export type ImportMeasure = MeasureTarget & {
  agreementMeasureId: number
  measureName: string
  existing: ExistingPeriod[]
}

export type ImportRow = {
  line: number
  measureName: string | null
  agreementMeasureId: number | null
  periodStart: string | null
  periodEnd: string | null
  actualValue: string | null
  notes: string | null
  statusCode: ResultStatus | null
  problems: string[]
}

export type ImportReport = { rows: ImportRow[]; valid: boolean; problemCount: number }

const measureKey = (name: string) => name.trim().toLowerCase()

/**
 * Check every row of an import. `measures` are the measures rows may name
 * (keyed by lower-case name); `single` is the measure when the import is for
 * one measure (no measure_name column). Rows must not overlap stored results
 * or each other.
 */
export function checkImport(
  csvText: string,
  options: { single?: ImportMeasure; measures?: ImportMeasure[]; today: string },
): ImportReport {
  const records = parseCsv(csvText)
  if (records.length === 0) throw new HttpError(422, 'The file is empty.')
  const columns = readHeader(records[0].fields, !options.single)
  const data = records.slice(1)
  if (data.length === 0) throw new HttpError(422, 'The file has a header but no rows.')
  if (data.length > IMPORT_MAX_ROWS) throw new HttpError(422, `At most ${IMPORT_MAX_ROWS} rows can be imported at once (this file has ${data.length}).`)

  const byName = new Map((options.measures ?? []).map((m) => [measureKey(m.measureName), m]))
  const accepted = new Map<number, ExistingPeriod[]>()
  const width = records[0].fields.length
  const named = namedWidth(records[0].fields)
  const cell = (fields: string[], column: ImportColumn) => {
    const index = columns.get(column)
    return index == null ? undefined : fields[index]
  }

  const rows = data.map(({ line, fields }): ImportRow => {
    const problems: string[] = []
    if (fields.length !== width) problems.push(`Expected ${width} values, found ${fields.length}.`)
    if (fields.slice(named).some((f) => f.trim() !== '')) problems.push('Has a value in a column without a name.')
    let measure = options.single ?? null
    const nameCell = options.single ? null : (cell(fields, 'measure_name') ?? '').trim()
    if (!options.single) {
      if (!nameCell) problems.push('measure_name is required.')
      else {
        measure = byName.get(measureKey(nameCell)) ?? null
        if (!measure) problems.push(`No active measure named "${nameCell}" on this version.`)
      }
    }
    const checked = checkResult({
      periodStart: cell(fields, 'period_start'),
      periodEnd: cell(fields, 'period_end'),
      actualValue: cell(fields, 'actual_value'),
      notes: cell(fields, 'notes') ?? null,
    }, options.today, true)
    const value = 'value' in checked ? checked.value : null
    if ('problems' in checked) problems.push(...checked.problems)

    let statusCode: ResultStatus | null = null
    if (measure && value) {
      statusCode = resultStatus(value.actualValue, measure)
      const stored = measure.existing.find((p) => periodsOverlap(p, value))
      if (stored) {
        const where = stored.versionNumber != null ? ` on version ${stored.versionNumber}` : ''
        problems.push(`Overlaps the recorded result for ${stored.periodStart} to ${stored.periodEnd}${where}.`)
      }
      const earlier = accepted.get(measure.agreementMeasureId) ?? []
      const clash = earlier.find((p) => periodsOverlap(p, value))
      if (clash) problems.push(`Overlaps another row in this file (${clash.periodStart} to ${clash.periodEnd}).`)
      earlier.push({ periodStart: value.periodStart, periodEnd: value.periodEnd })
      accepted.set(measure.agreementMeasureId, earlier)
    }
    return {
      line,
      measureName: measure?.measureName ?? nameCell ?? null,
      agreementMeasureId: measure?.agreementMeasureId ?? null,
      periodStart: value?.periodStart ?? null,
      periodEnd: value?.periodEnd ?? null,
      actualValue: value?.actualValue ?? null,
      notes: value?.notes ?? null,
      statusCode,
      problems,
    }
  })
  /** Rows with at least one problem. */
  const problemCount = rows.filter((row) => row.problems.length > 0).length
  return { rows, valid: problemCount === 0, problemCount }
}

/** A one-line summary of an import's first problems, for the 422 message. */
export function importProblemSummary(report: ImportReport, shown = 3): string {
  const bad = report.rows.filter((r) => r.problems.length > 0)
  const parts = bad.slice(0, shown).map((r) => `Line ${r.line}: ${r.problems[0].replace(/\.$/, '')}.`)
  const more = bad.length > shown ? ` And ${bad.length - shown} more row${bad.length - shown === 1 ? '' : 's'}.` : ''
  return `Nothing was imported: ${bad.length} row${bad.length === 1 ? ' has' : 's have'} problems. ${parts.join(' ')}${more}`
}

// ── Compliance ──────────────────────────────────────────────────────────────

export type ComplianceRow = {
  agreementId: number
  agreementCode: string
  agreementTitle: string
  owningTeamId: number | null
  owningTeamName: string | null
  periodEnd: string
  statusCode: ResultStatus
}

export type ComplianceCounts = { met: number; atRisk: number; breached: number; noTarget: number; assessed: number; compliancePct: number | null }

const emptyCounts = (): ComplianceCounts => ({ met: 0, atRisk: 0, breached: 0, noTarget: 0, assessed: 0, compliancePct: null })

function add(counts: ComplianceCounts, status: ResultStatus) {
  if (status === 'MET') counts.met++
  else if (status === 'AT_RISK') counts.atRisk++
  else if (status === 'BREACHED') counts.breached++
  else counts.noTarget++
}

/** Compliance: results not breached, as a share of results with a target (one decimal place). */
function finish(counts: ComplianceCounts): ComplianceCounts {
  counts.assessed = counts.met + counts.atRisk + counts.breached
  counts.compliancePct = counts.assessed === 0 ? null : Math.round(((counts.met + counts.atRisk) / counts.assessed) * 1000) / 10
  return counts
}

/** The `months` calendar months up to and including today's, as yyyy-MM. */
export function monthRange(today: string, months: number): string[] {
  const [year, month] = today.split('-').map(Number)
  const index = year * 12 + month - 1
  return Array.from({ length: months }, (_, i) => {
    const m = index - (months - 1) + i
    return `${String(Math.floor(m / 12)).padStart(4, '0')}-${String((m % 12) + 1).padStart(2, '0')}`
  })
}

/**
 * Compliance by agreement, by owning team and by month (of the period end),
 * plus overall. Every agreement gets one entry per month in `months`.
 */
export function summariseCompliance(rows: ComplianceRow[], months: string[]) {
  const overall = emptyCounts()
  const byMonth = new Map(months.map((m) => [m, emptyCounts()]))
  const agreements = new Map<number, { agreementId: number; agreementCode: string; agreementTitle: string; owningTeamName: string | null; totals: ComplianceCounts; months: Map<string, ComplianceCounts> }>()
  const teams = new Map<string, { owningTeamId: number | null; owningTeamName: string | null; totals: ComplianceCounts }>()
  for (const row of rows) {
    const month = row.periodEnd.slice(0, 7)
    if (!byMonth.has(month)) continue
    add(overall, row.statusCode)
    add(byMonth.get(month)!, row.statusCode)
    let entry = agreements.get(row.agreementId)
    if (!entry) {
      entry = { agreementId: row.agreementId, agreementCode: row.agreementCode, agreementTitle: row.agreementTitle, owningTeamName: row.owningTeamName, totals: emptyCounts(), months: new Map(months.map((m) => [m, emptyCounts()])) }
      agreements.set(row.agreementId, entry)
    }
    add(entry.totals, row.statusCode)
    add(entry.months.get(month)!, row.statusCode)
    const teamKey = String(row.owningTeamId ?? 'none')
    let team = teams.get(teamKey)
    if (!team) {
      team = { owningTeamId: row.owningTeamId, owningTeamName: row.owningTeamName, totals: emptyCounts() }
      teams.set(teamKey, team)
    }
    add(team.totals, row.statusCode)
  }
  const byPct = (a: { totals: ComplianceCounts }, b: { totals: ComplianceCounts }) =>
    (a.totals.compliancePct ?? 101) - (b.totals.compliancePct ?? 101)
  return {
    overall: finish(overall),
    months: months.map((month) => ({ month, ...finish(byMonth.get(month)!) })),
    agreements: [...agreements.values()]
      .map(({ months: perMonth, totals, ...rest }) => ({
        ...rest,
        ...finish(totals),
        totals,
        trend: months.map((month) => ({ month, ...finish(perMonth.get(month)!) })),
      }))
      .sort((a, b) => byPct(a, b) || a.agreementCode.localeCompare(b.agreementCode))
      .map(({ totals: _totals, ...rest }) => rest),
    teams: [...teams.values()]
      .map(({ totals, ...rest }) => ({ ...rest, ...finish(totals), totals }))
      .sort((a, b) => byPct(a, b) || (a.owningTeamName ?? '').localeCompare(b.owningTeamName ?? ''))
      .map(({ totals: _totals, ...rest }) => rest),
  }
}
