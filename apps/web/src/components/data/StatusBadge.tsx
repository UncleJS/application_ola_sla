import { cn } from '../../lib/utils'

const STATUS_STYLES: Record<string, string> = {
  DRAFT: 'bg-gray-800 text-gray-300 border-gray-600',
  ACTIVE: 'bg-green-900 text-green-300 border-green-600',
  APPROVED: 'bg-blue-900 text-blue-300 border-blue-600',
  UNDER_REVIEW: 'bg-amber-900 text-amber-300 border-amber-600',
  REJECTED: 'bg-red-900 text-red-300 border-red-600',
  RETURNED_FOR_REWORK: 'bg-orange-900 text-orange-300 border-orange-600',
  SUPERSEDED: 'bg-purple-900 text-purple-300 border-purple-600',
  RETIRED: 'bg-zinc-800 text-zinc-400 border-zinc-600',
  PENDING: 'bg-amber-900 text-amber-300 border-amber-600',
}

interface StatusBadgeProps {
  status?: string | null
  className?: string
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const label = status ?? '—'
  const style = STATUS_STYLES[label] ?? 'bg-gray-800 text-gray-300 border-gray-600'
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold', style, className)}>
      {label.replace(/_/g, ' ')}
    </span>
  )
}
