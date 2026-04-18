import type { ReactNode } from 'react'
import { Button } from '../ui/Button'

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm, onCancel }: ConfirmDialogProps) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-md rounded-xl border border-border bg-background-panel p-6 shadow-2xl space-y-4">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        <div className="text-sm text-foreground">{message}</div>
        <div className="flex justify-end gap-3 pt-2">
          <button
            onClick={onCancel}
            className="px-4 py-2 rounded-md border border-border bg-background-elevated text-sm text-foreground hover:brightness-110 transition"
          >
            {cancelLabel}
          </button>
          <Button
            onClick={onConfirm}
            className={danger ? 'bg-red-700 hover:brightness-110' : ''}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
