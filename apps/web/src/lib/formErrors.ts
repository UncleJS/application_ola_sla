// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
//
// Helpers for accessible form errors:
// - a field is only marked aria-invalid="true" (and linked to its error text through
//   aria-describedby) once it has an error to show; otherwise aria-invalid="false";
// - after a failed submit, focus moves to the first invalid field so its error is read;
// - each form has one polite live region for form-level messages (see FormStatus).

export type FieldErrors = Record<string, string | undefined>

export function errorIdFor(fieldId: string) {
  return `${fieldId}-error`
}

/** ARIA props for a field with id `fieldId` given its current error message. */
export function fieldA11y(fieldId: string, error?: string, extraDescribedBy?: string) {
  const describedBy = [extraDescribedBy, error ? errorIdFor(fieldId) : null].filter(Boolean).join(' ')
  return {
    id: fieldId,
    'aria-invalid': Boolean(error),
    'aria-describedby': describedBy || undefined,
  } as const
}

/** Move focus to the first invalid control inside `root` (after a failed submit). */
export function focusFirstInvalid(root: HTMLElement | null) {
  if (!root) return
  const target = root.querySelector<HTMLElement>(
    '[aria-invalid="true"], input:invalid, select:invalid, textarea:invalid',
  )
  target?.focus()
}

export function hasErrors(errors: FieldErrors) {
  return Object.values(errors).some(Boolean)
}
