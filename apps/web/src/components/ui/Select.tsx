import type { SelectHTMLAttributes } from 'react'
import { cn } from '../../lib/utils'

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'w-full rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none focus:border-primary',
        className,
      )}
      {...props}
    />
  )
}
