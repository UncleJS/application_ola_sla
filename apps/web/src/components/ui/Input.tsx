import type { InputHTMLAttributes } from 'react'
import { cn } from '../../lib/utils'

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'w-full rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none ring-0 placeholder:text-foreground/70 focus:border-primary',
        className,
      )}
      {...props}
    />
  )
}
