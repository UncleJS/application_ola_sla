// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { PropsWithChildren } from 'react'
import { cn } from '../../lib/utils'

export function Card({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <section className={cn('rounded-xl border border-border bg-background-panel p-4 shadow-sm', className)}>{children}</section>
}
