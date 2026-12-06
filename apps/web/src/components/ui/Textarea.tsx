// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'min-h-28 w-full rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground outline-none placeholder:text-foreground/75 focus:border-primary',
        className,
      )}
      {...props}
    />
  )
}
