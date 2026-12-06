// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'

// Hover states set background AND text explicitly so a generic hover rule can never leave
// unreadable text on the primary/danger fills.
const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border-primary bg-primary text-primary-contrast enabled:hover:bg-primary-strong enabled:hover:text-primary-contrast',
  secondary:
    'border-border bg-background-elevated text-foreground enabled:hover:bg-muted enabled:hover:text-foreground',
  danger:
    'border-danger bg-danger text-danger-contrast enabled:hover:bg-danger/85 enabled:hover:text-danger-contrast',
  ghost:
    'border-transparent bg-transparent text-foreground enabled:hover:bg-muted enabled:hover:text-foreground',
}

type ButtonProps = ComponentProps<'button'> & { variant?: ButtonVariant }

export function Button({ className, variant = 'primary', type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center rounded-md border px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60',
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  )
}
