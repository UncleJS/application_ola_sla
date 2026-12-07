// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { DiffLine } from './types'

/** A diff line with its line numbers on each side (null where the line does not exist). */
export type NumberedLine = DiffLine & { fromLine: number | null; toLine: number | null }

export type DiffSegment =
  | { kind: 'lines'; lines: NumberedLine[] }
  /** A run of unchanged lines, folded away; `lines` holds them for expanding. */
  | { kind: 'skip'; lines: NumberedLine[] }

export function numberLines(lines: DiffLine[]): NumberedLine[] {
  let fromLine = 0
  let toLine = 0
  return lines.map((line) => ({
    ...line,
    fromLine: line.op === 'add' ? null : ++fromLine,
    toLine: line.op === 'remove' ? null : ++toLine,
  }))
}

/**
 * Splits a diff into shown and folded segments: changes are shown with
 * `context` unchanged lines around them, and longer unchanged runs are folded.
 * A fold is only made when it hides more than `minFold` lines.
 */
export function foldDiff(lines: DiffLine[], context = 3, minFold = 2): DiffSegment[] {
  const numbered = numberLines(lines)
  const keep = numbered.map(() => false)
  numbered.forEach((line, index) => {
    if (line.op === 'equal') return
    for (let i = Math.max(0, index - context); i <= Math.min(numbered.length - 1, index + context); i++) keep[i] = true
  })
  const segments: DiffSegment[] = []
  let index = 0
  while (index < numbered.length) {
    const shown = keep[index]
    let end = index
    while (end < numbered.length && keep[end] === shown) end++
    const run = numbered.slice(index, end)
    if (!shown && run.length > minFold) segments.push({ kind: 'skip', lines: run })
    else {
      const last = segments[segments.length - 1]
      if (last?.kind === 'lines') last.lines.push(...run)
      else segments.push({ kind: 'lines', lines: run })
    }
    index = end
  }
  return segments
}

/**
 * The versions to compare when the page opens: `to` is the requested version
 * (or the current one, or the newest), `from` the newest version older than
 * it. For the first version, it is compared with the next one, older first.
 * Two requested versions are kept as given (either order). Null when there
 * are fewer than two versions or a requested one is not on the agreement.
 */
/**
 * What differs between two matched items, as "Label: before → after" parts,
 * for the given fields. Empty when they are the same.
 */
export function describeItemChange<T extends Record<string, unknown>>(from: T, to: T, fields: [key: keyof T, label: string][]): string[] {
  const show = (value: unknown) => (value == null || value === '' ? '(none)' : `"${String(value)}"`)
  return fields.filter(([key]) => from[key] !== to[key]).map(([key, label]) => `${label} ${show(from[key])} → ${show(to[key])}`)
}

export function defaultCompareIds(
  versions: { agreementVersionId: number; versionNumber: number; isCurrent?: number | boolean }[],
  requestedTo?: number | null,
  requestedFrom?: number | null,
): { from: number; to: number } | null {
  if (versions.length < 2) return null
  const sorted = [...versions].sort((a, b) => a.versionNumber - b.versionNumber)
  const find = (id: number | null | undefined) => (id == null ? undefined : sorted.find((v) => v.agreementVersionId === id))
  const to = requestedTo != null
    ? find(requestedTo)
    : sorted.find((v) => v.isCurrent === 1 || v.isCurrent === true) ?? sorted[sorted.length - 1]
  if (!to) return null
  let from = requestedFrom != null ? find(requestedFrom) : undefined
  if (requestedFrom != null && !from) return null
  if (!from) {
    const older = sorted.filter((v) => v.versionNumber < to.versionNumber)
    from = older[older.length - 1]
    if (!from) {
      const newer = sorted.find((v) => v.versionNumber > to.versionNumber)
      return newer ? { from: to.agreementVersionId, to: newer.agreementVersionId } : null
    }
  }
  if (from.agreementVersionId === to.agreementVersionId) return null
  return { from: from.agreementVersionId, to: to.agreementVersionId }
}
