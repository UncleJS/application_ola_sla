// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { ReactNode } from 'react'
import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'

interface SlideOverProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** Optional extra classes for the drawer (e.g. a different max width). */
  className?: string
}

/**
 * Side drawer built on a native <dialog> opened with showModal(). Closed, the dialog is
 * display:none so nothing inside it is tabbable; Esc fires `cancel`, which we route to
 * onClose so React state stays the source of truth. Slide-in uses @starting-style
 * (see dialog.drawer in index.css).
 */
export function SlideOver({ open, onClose, title, children, className }: SlideOverProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    else if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      className={cn('drawer', className)}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        // Clicks outside the drawer's box land on the dialog's ::backdrop, which reports
        // the dialog itself as target; only close when the pointer is outside its rect.
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
        if (!inside) onClose()
      }}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
        <h2 id={titleId} className="text-lg font-semibold text-foreground">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${title}`}
          className="rounded-md p-1 text-foreground hover:bg-muted"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {children}
      </div>
    </dialog>
  )
}
