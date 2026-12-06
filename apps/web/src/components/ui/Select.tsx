// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'

export function Select({ className, ...props }: ComponentProps<'select'>) {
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
