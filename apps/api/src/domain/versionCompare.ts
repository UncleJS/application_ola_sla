// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Comparing two versions of an agreement: changed fields, added/removed/changed
 * services, parties, RACI and measures, and a line diff of the document body.
 * Pure functions: the route loads the versions and the names.
 */

// ── Line diff ───────────────────────────────────────────────────────────────

export type DiffOp = { op: 'equal' | 'add' | 'remove'; text: string }

/** Above this many edits the document diff is not computed (memory grows with its square). */
export const MAX_DIFF_EDITS = 2000
/** Above this many differing lines (both sides, after the common start and end) the diff is not computed. */
export const MAX_DIFF_LINES = 50_000
/** Upper bound on the diagonal steps the search may take, so one request cannot hold the event loop. */
export const MAX_DIFF_WORK = 20_000_000

export function splitLines(text: string | null | undefined): string[] {
  if (text == null || text === '') return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // A final newline does not start another (empty) line.
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

export type DiffLimits = { maxEdits?: number; maxLines?: number; maxWork?: number }

/**
 * The shortest line edit script from `a` to `b` (Myers' O(ND) algorithm), or
 * null when it is beyond the limits: more than `maxEdits` insertions and
 * deletions, more than `maxLines` lines left after the common start and end,
 * or more than `maxWork` search steps.
 */
export function diffLines(a: string[], b: string[], limits: DiffLimits = {}): DiffOp[] | null {
  const { maxEdits = MAX_DIFF_EDITS, maxLines = MAX_DIFF_LINES, maxWork = MAX_DIFF_WORK } = limits
  // The common prefix and suffix need no search.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  if (endA - start + (endB - start) > maxLines) return null
  const head: DiffOp[] = a.slice(0, start).map((text) => ({ op: 'equal', text }))
  const tail: DiffOp[] = a.slice(endA).map((text) => ({ op: 'equal', text }))
  const middle = myers(a.slice(start, endA), b.slice(start, endB), maxEdits, maxWork)
  return middle ? [...head, ...middle, ...tail] : null
}

/** Each distinct line as a small integer, so the search compares numbers, not strings. */
function intern(a: string[], b: string[]): [Int32Array, Int32Array] {
  const ids = new Map<string, number>()
  const map = (lines: string[]) => Int32Array.from(lines, (line) => {
    let id = ids.get(line)
    if (id === undefined) {
      id = ids.size
      ids.set(line, id)
    }
    return id
  })
  return [map(a), map(b)]
}

function myers(a: string[], b: string[], maxEdits: number, maxWork: number): DiffOp[] | null {
  const n = a.length
  const m = b.length
  if (n === 0) return b.map((text) => ({ op: 'add', text }))
  if (m === 0) return a.map((text) => ({ op: 'remove', text }))
  const [ia, ib] = intern(a, b)
  const limit = Math.min(n + m, maxEdits)
  const offset = limit + 1
  const v = new Int32Array(2 * limit + 3)
  // trace[d] holds v for diagonals -d..d before step d.
  const trace: Int32Array[] = []
  let work = 0
  for (let d = 0; d <= limit; d++) {
    trace.push(v.slice(offset - d, offset + d + 1))
    work += d + 1
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k
      const startX = x
      while (x < n && y < m && ia[x] === ib[y]) {
        x++
        y++
      }
      work += x - startX
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(a, b, trace, d)
    }
    if (work > maxWork) return null
  }
  return null
}

function backtrack(a: string[], b: string[], trace: Int32Array[], edits: number): DiffOp[] {
  const ops: DiffOp[] = []
  let x = a.length
  let y = b.length
  for (let d = edits; d > 0; d--) {
    const vd = trace[d]
    const at = (k: number) => vd[k + d]
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const prevK = down ? k + 1 : k - 1
    const prevX = at(prevK)
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      ops.push({ op: 'equal', text: a[x - 1] })
      x--
      y--
    }
    if (down) ops.push({ op: 'add', text: b[y - 1] })
    else ops.push({ op: 'remove', text: a[x - 1] })
    x = prevX
    y = prevY
  }
  while (x > 0 && y > 0) {
    ops.push({ op: 'equal', text: a[x - 1] })
    x--
    y--
  }
  return ops.reverse()
}

export type DocumentDiff = {
  /** True when the diff was too large to compute; `lines` is then empty. */
  tooLarge: boolean
  added: number
  removed: number
  lines: DiffOp[]
}

export function diffDocuments(from: string | null | undefined, to: string | null | undefined): DocumentDiff {
  const a = splitLines(from)
  const b = splitLines(to)
  const lines = diffLines(a, b)
  if (!lines) return { tooLarge: true, added: 0, removed: 0, lines: [] }
  return {
    tooLarge: false,
    added: lines.filter((line) => line.op === 'add').length,
    removed: lines.filter((line) => line.op === 'remove').length,
    lines,
  }
}

// ── Version content ─────────────────────────────────────────────────────────

/** Resolves ids to names (archived records included); null when unknown. */
export type NameLookup = {
  team: (id: number) => string | null
  client: (id: number) => string | null
  supplier: (id: number) => string | null
}

type RaciLike = { roleCode: string; roleName?: string | null; internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null; notes?: string | null }
type PartyLike = { partyType: string; roleLabel: string; internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null; notes?: string | null }
type MeasureLike = {
  measureName: string
  measureDescription?: string | null
  categoryName?: string | null
  unitName?: string | null
  unitSymbol?: string | null
  targetValue?: string | null
  thresholdValue?: string | null
  higherIsBetter?: number | boolean | null
  formula?: string | null
  measurementSource?: string | null
  frequencyName?: string | null
  reportingPeriod?: string | null
  raciAssignments?: RaciLike[]
}

export type VersionLike = {
  agreementVersionId: number
  versionNumber: number
  versionTitle: string
  statusCode: string
  documentFormatCode?: string | null
  effectiveFrom?: string | null
  reviewDueDate?: string | null
  ownerTeamId?: number | null
  summaryOfChanges?: string | null
  documentBody?: string | null
  services?: { serviceId: number; serviceName: string }[]
  raciAssignments?: RaciLike[]
  parties?: PartyLike[]
  measures?: MeasureLike[]
}

export type FieldChange = { field: string; label: string; from: string | null; to: string | null }

export type RaciItem = { role: string; target: string; notes: string | null }
export type PartyItem = { partyType: string; party: string; roleLabel: string; notes: string | null }
export type ListDiff<T> = { added: T[]; removed: T[]; changed: { from: T; to: T }[] }

export type MeasureChange = { measureName: string; fields: FieldChange[]; raci: ListDiff<RaciItem> }

export type VersionComparison = {
  fields: FieldChange[]
  services: { added: string[]; removed: string[] }
  parties: ListDiff<PartyItem>
  raci: ListDiff<RaciItem>
  measures: { added: string[]; removed: string[]; changed: MeasureChange[]; unchanged: number }
  document: DocumentDiff
}

/** Empty text counts as no value, so '' and null are not reported as a change. */
function clean(value: string | null | undefined): string | null {
  if (value == null) return null
  const text = String(value)
  return text.trim() === '' ? null : text
}

/** DECIMAL values come back padded ('99.5000'); compare and show them without the padding. */
export function cleanDecimal(value: string | number | null | undefined): string | null {
  const text = clean(value == null ? null : String(value))
  if (text == null || !/^-?\d+(\.\d+)?$/.test(text.trim())) return text
  const trimmed = text.trim()
  return trimmed.includes('.') ? trimmed.replace(/0+$/, '').replace(/\.$/, '') : trimmed
}

function fieldChanges(spec: [field: string, label: string, from: string | null, to: string | null][]): FieldChange[] {
  return spec.filter(([, , from, to]) => from !== to).map(([field, label, from, to]) => ({ field, label, from, to }))
}

export function targetName(item: { internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null }, names: NameLookup): string {
  if (item.internalTeamId != null) return `Team: ${names.team(item.internalTeamId) ?? `team#${item.internalTeamId}`}`
  if (item.clientId != null) return `Client: ${names.client(item.clientId) ?? `client#${item.clientId}`}`
  if (item.supplierId != null) return `Supplier: ${names.supplier(item.supplierId) ?? `supplier#${item.supplierId}`}`
  return '—'
}

function targetKey(item: { internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null }): string {
  return `t${item.internalTeamId ?? ''}c${item.clientId ?? ''}s${item.supplierId ?? ''}`
}

/**
 * Pairs the items of two lists by key: keys only in `to` are added, only in
 * `from` removed, and in both but with a different value changed. Duplicate
 * keys pair up in order.
 */
export function diffKeyed<S, T>(from: S[], to: S[], key: (item: S) => string, view: (item: S) => T): ListDiff<T> {
  const result: ListDiff<T> = { added: [], removed: [], changed: [] }
  const pending = new Map<string, S[]>()
  for (const item of from) {
    const list = pending.get(key(item)) ?? []
    list.push(item)
    pending.set(key(item), list)
  }
  for (const item of to) {
    const match = pending.get(key(item))?.shift()
    if (!match) {
      result.added.push(view(item))
      continue
    }
    const before = view(match)
    const after = view(item)
    if (JSON.stringify(before) !== JSON.stringify(after)) result.changed.push({ from: before, to: after })
  }
  for (const rest of pending.values()) for (const item of rest) result.removed.push(view(item))
  return result
}

function diffRaci(from: RaciLike[], to: RaciLike[], names: NameLookup): ListDiff<RaciItem> {
  return diffKeyed(
    from,
    to,
    (item) => `${item.roleCode}|${targetKey(item)}`,
    (item) => ({ role: item.roleName ?? item.roleCode, target: targetName(item, names), notes: clean(item.notes) }),
  )
}

export const unitLabel = (measure: MeasureLike) =>
  clean(measure.unitName) == null ? null : measure.unitSymbol ? `${measure.unitName} (${measure.unitSymbol})` : String(measure.unitName)

export const directionLabel = (value: number | boolean | null | undefined) =>
  value == null ? 'Automatic' : Number(value) ? 'Higher is better' : 'Lower is better'

function measureFields(from: MeasureLike, to: MeasureLike): FieldChange[] {
  return fieldChanges([
    ['measureDescription', 'Description', clean(from.measureDescription), clean(to.measureDescription)],
    ['category', 'Category', clean(from.categoryName), clean(to.categoryName)],
    ['unit', 'Unit', unitLabel(from), unitLabel(to)],
    ['targetValue', 'Target', cleanDecimal(from.targetValue), cleanDecimal(to.targetValue)],
    ['thresholdValue', 'Threshold', cleanDecimal(from.thresholdValue), cleanDecimal(to.thresholdValue)],
    ['higherIsBetter', 'Better when', directionLabel(from.higherIsBetter), directionLabel(to.higherIsBetter)],
    ['formula', 'Formula', clean(from.formula), clean(to.formula)],
    ['measurementSource', 'Measurement source', clean(from.measurementSource), clean(to.measurementSource)],
    ['frequency', 'Frequency', clean(from.frequencyName), clean(to.frequencyName)],
    ['reportingPeriod', 'Reporting period', clean(from.reportingPeriod), clean(to.reportingPeriod)],
  ])
}

/** Measures are matched by name (unique per version, case and outer spaces ignored). */
const measureKey = (measure: MeasureLike) => measure.measureName.trim().toLowerCase()

function diffMeasures(from: MeasureLike[], to: MeasureLike[], names: NameLookup): VersionComparison['measures'] {
  const result: VersionComparison['measures'] = { added: [], removed: [], changed: [], unchanged: 0 }
  const byKey = new Map(from.map((measure) => [measureKey(measure), measure]))
  for (const measure of to) {
    const previous = byKey.get(measureKey(measure))
    if (!previous) {
      result.added.push(measure.measureName)
      continue
    }
    byKey.delete(measureKey(measure))
    const fields = measureFields(previous, measure)
    if (previous.measureName !== measure.measureName) {
      fields.unshift({ field: 'measureName', label: 'Name', from: previous.measureName, to: measure.measureName })
    }
    const raci = diffRaci(previous.raciAssignments ?? [], measure.raciAssignments ?? [], names)
    if (fields.length || raci.added.length || raci.removed.length || raci.changed.length) {
      result.changed.push({ measureName: measure.measureName, fields, raci })
    } else {
      result.unchanged++
    }
  }
  for (const measure of byKey.values()) result.removed.push(measure.measureName)
  return result
}

export function compareVersions(from: VersionLike, to: VersionLike, names: NameLookup): VersionComparison {
  const team = (id: number | null | undefined) => (id == null ? null : names.team(id) ?? `team#${id}`)
  const fromServices = new Map((from.services ?? []).map((s) => [s.serviceId, s.serviceName]))
  const toServices = new Map((to.services ?? []).map((s) => [s.serviceId, s.serviceName]))
  return {
    fields: fieldChanges([
      ['versionTitle', 'Title', clean(from.versionTitle), clean(to.versionTitle)],
      ['statusCode', 'Status', from.statusCode, to.statusCode],
      ['documentFormatCode', 'Document format', clean(from.documentFormatCode), clean(to.documentFormatCode)],
      ['effectiveFrom', 'Effective from', clean(from.effectiveFrom), clean(to.effectiveFrom)],
      ['reviewDueDate', 'Review due', clean(from.reviewDueDate), clean(to.reviewDueDate)],
      ['ownerTeam', 'Owner team', team(from.ownerTeamId), team(to.ownerTeamId)],
      ['summaryOfChanges', 'Summary of changes', clean(from.summaryOfChanges), clean(to.summaryOfChanges)],
    ]),
    services: {
      added: [...toServices].filter(([id]) => !fromServices.has(id)).map(([, name]) => name),
      removed: [...fromServices].filter(([id]) => !toServices.has(id)).map(([, name]) => name),
    },
    parties: diffKeyed(
      from.parties ?? [],
      to.parties ?? [],
      (item) => `${item.partyType}|${targetKey(item)}|${item.roleLabel.trim().toLowerCase()}`,
      (item) => ({ partyType: item.partyType, party: targetName(item, names), roleLabel: item.roleLabel, notes: clean(item.notes) }),
    ),
    raci: diffRaci(from.raciAssignments ?? [], to.raciAssignments ?? [], names),
    measures: diffMeasures(from.measures ?? [], to.measures ?? [], names),
    document: diffDocuments(from.documentBody, to.documentBody),
  }
}
