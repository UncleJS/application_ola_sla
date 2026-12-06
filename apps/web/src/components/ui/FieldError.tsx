// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { errorIdFor } from '../../lib/formErrors'

/** Inline error text for one field; rendered only while there is an error to show. */
export function FieldError({ fieldId, message }: { fieldId: string; message?: string }) {
  if (!message) return null
  return (
    <p id={errorIdFor(fieldId)} className="mt-1 text-xs font-medium text-danger">
      {message}
    </p>
  )
}

/**
 * The form's single polite live region. It is always rendered (empty when there is
 * nothing to say) so screen readers pick up changes to its text.
 */
export function FormStatus({ message, className }: { message?: string | null; className?: string }) {
  return (
    <p aria-live="polite" className={message ? `rounded-md border border-danger bg-danger/10 px-3 py-2 text-sm text-foreground ${className ?? ''}` : 'visually-hidden'}>
      {message ?? ''}
    </p>
  )
}

/** Visible "(required)" marker so required fields are not indicated by colour or an asterisk alone. */
export function RequiredMark() {
  return <span className="ml-1 text-xs font-normal text-foreground">(required)</span>
}
