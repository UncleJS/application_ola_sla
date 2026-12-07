// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { sparkline } from '../../lib/results'

type Props = {
  /** Values in time order (oldest first); null leaves a gap. */
  values: (number | null)[]
  /** Optional per-point colours (CSS colour, e.g. a theme variable), same length as values. */
  colors?: (string | null)[]
  /** A dashed reference line, e.g. the target. */
  reference?: number | null
  width?: number
  height?: number
  /** Accessible description of what the line shows (the SVG is role="img"). */
  label: string
  className?: string
}

/** A small inline trend line drawn with theme colours. */
export function Sparkline({ values, colors, reference, width = 120, height = 32, label, className }: Props) {
  const line = sparkline(values, width, height, reference, 3)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className={className}>
      {line.referenceY != null && (
        <line x1={0} x2={width} y1={line.referenceY} y2={line.referenceY} stroke="var(--color-border)" strokeWidth={1} strokeDasharray="3 3" />
      )}
      {line.path && <path d={line.path} fill="none" stroke="var(--color-info)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />}
      {line.points.map((p, i) =>
        p ? <circle key={i} cx={p.x} cy={p.y} r={2.25} fill={colors?.[i] ?? 'var(--color-info)'} stroke="var(--color-background-panel)" strokeWidth={0.75} /> : null,
      )}
    </svg>
  )
}
