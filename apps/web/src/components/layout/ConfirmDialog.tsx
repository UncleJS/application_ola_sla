// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { ReactNode } from 'react'
import { useEffect, useId, useRef } from 'react'
import { Button } from '../ui/Button'

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Destructive action: the confirm button turns red and focus starts on Cancel. */
  danger?: boolean
  /** While true the confirm button is disabled and the dialog cannot be dismissed. */
  pending?: boolean
  /** Extra reason to keep confirm disabled (e.g. a required reason field is empty). */
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Modal confirmation built on the native <dialog> element opened with showModal():
 * the browser provides the modal semantics, focus containment, Esc handling and the
 * inert background, so there is no role, aria-modal or hand-rolled focus trap here.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  pending = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const messageId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      // Native autofocus (not React's autoFocus, which fires on mount): the dialog's
      // focusing steps move focus to the safe action for destructive confirmations.
      cancelRef.current?.toggleAttribute('autofocus', danger)
      confirmRef.current?.toggleAttribute('autofocus', !danger)
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, danger])

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onCancel={(event) => {
        // Esc: keep the dialog while an action is in flight, otherwise let the parent close it.
        event.preventDefault()
        if (!pending) onCancel()
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the <dialog> itself (the content wrapper fills it).
        if (event.target === event.currentTarget && !pending) onCancel()
      }}
    >
      <div className="space-y-4 p-6">
        <h2 id={titleId} className="text-lg font-semibold text-foreground">{title}</h2>
        <div id={messageId} className="text-sm text-foreground">{message}</div>
        <div className="flex justify-end gap-3 pt-2">
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            ref={confirmRef}
            variant={danger ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={pending || confirmDisabled}
            aria-busy={pending || undefined}
          >
            {pending ? 'Working…' : confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  )
}
