import { cn } from '../../lib/utils'

// Status is conveyed via background/border hue; all text stays text-foreground
// for high-contrast readability (gray/zinc/slate text classes are forbidden).
const STATUS_STYLES: Record<string, string> = {
  DRAFT: 'bg-white/5 text-foreground border-white/20',
  ACTIVE: 'bg-green-900 text-foreground border-green-600',
  APPROVED: 'bg-blue-900 text-foreground border-blue-600',
  UNDER_REVIEW: 'bg-amber-900 text-foreground border-amber-600',
  REJECTED: 'bg-red-900 text-foreground border-red-600',
  RETURNED_FOR_REWORK: 'bg-orange-900 text-foreground border-orange-600',
  SUPERSEDED: 'bg-purple-900 text-foreground border-purple-600',
  RETIRED: 'bg-white/5 text-foreground border-white/20',
  PENDING: 'bg-amber-900 text-foreground border-amber-600',
}

interface StatusBadgeProps {
  status?: string | null
  className?: string
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const label = status ?? '—'
  const style = STATUS_STYLES[label] ?? 'bg-white/5 text-foreground border-white/20'
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold', style, className)}>
      {label.replace(/_/g, ' ')}
    </span>
  )
}
