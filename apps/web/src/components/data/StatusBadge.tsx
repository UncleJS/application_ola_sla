// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { cn } from '../../lib/utils'

// Status is conveyed by the label text plus a tinted border/background from the theme
// tokens; the text itself always stays text-foreground for contrast in both themes.
const STATUS_STYLES: Record<string, string> = {
  DRAFT: 'bg-muted border-border',
  ACTIVE: 'bg-primary/15 border-primary',
  APPROVED: 'bg-info/15 border-info',
  UNDER_REVIEW: 'bg-warning/15 border-warning',
  REJECTED: 'bg-danger/15 border-danger',
  RETURNED_FOR_REWORK: 'bg-warning/15 border-warning border-dashed',
  SUPERSEDED: 'bg-muted border-border border-dashed',
  RETIRED: 'bg-muted border-border',
  PENDING: 'bg-warning/15 border-warning',
  ARCHIVED: 'bg-muted border-danger border-dashed',
  // Measure result statuses
  MET: 'bg-primary/15 border-primary',
  AT_RISK: 'bg-warning/15 border-warning',
  BREACHED: 'bg-danger/15 border-danger',
  NO_TARGET: 'bg-muted border-border border-dashed',
}

interface StatusBadgeProps {
  status?: string | null
  className?: string
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const label = status ?? '—'
  const style = STATUS_STYLES[label] ?? 'bg-muted border-border'
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold text-foreground', style, className)}>
      {label.replace(/_/g, ' ')}
    </span>
  )
}
