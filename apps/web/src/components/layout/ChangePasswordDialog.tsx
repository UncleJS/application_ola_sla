// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useState, type FormEvent } from 'react'
import { useApp } from '../../context/useApp'
import { useToast } from '../feedback/toastContext'
import { Button } from '../ui/Button'
import { FormStatus } from '../ui/FieldError'
import { Input } from '../ui/Input'
import { SlideOver } from './SlideOver'

// Mirrors the API's password policy for early feedback; the server decides.
const MIN_LENGTH = 12

interface ChangePasswordDialogProps {
  open: boolean
  onClose: () => void
}

/** Self-service password change. Other sessions are signed out; this one gets a fresh token. */
export function ChangePasswordDialog({ open, onClose }: ChangePasswordDialogProps) {
  const { api, replaceToken } = useApp()
  const { notify } = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function close() {
    if (busy) return
    setCurrent('')
    setNext('')
    setConfirm('')
    setProblem(null)
    onClose()
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (next.length < MIN_LENGTH) return setProblem(`The new password must be at least ${MIN_LENGTH} characters long.`)
    if (!/\p{L}/u.test(next) || !/\p{Nd}/u.test(next)) return setProblem('The new password must contain at least one letter and one digit.')
    if (next !== confirm) return setProblem('The new passwords do not match.')
    if (next === current) return setProblem('The new password must be different from the current password.')
    setProblem(null)
    setBusy(true)
    try {
      const result = await api.changePassword({ currentPassword: current, newPassword: next })
      replaceToken(result.token)
      setBusy(false)
      notify('Password changed. Your other sessions have been signed out.')
      setCurrent('')
      setNext('')
      setConfirm('')
      onClose()
    } catch (e) {
      setProblem((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <SlideOver open={open} onClose={close} title="Change password">
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        <p className="text-sm text-foreground">
          At least {MIN_LENGTH} characters, with a letter and a digit. Changing it signs you out everywhere else.
        </p>
        <div>
          <label htmlFor="change-password-current" className="mb-1 block text-sm text-foreground">Current password</label>
          <Input id="change-password-current" type="password" autoComplete="current-password" required
            value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div>
          <label htmlFor="change-password-new" className="mb-1 block text-sm text-foreground">New password</label>
          <Input id="change-password-new" type="password" autoComplete="new-password" required minLength={MIN_LENGTH}
            value={next} onChange={(e) => setNext(e.target.value)} />
        </div>
        <div>
          <label htmlFor="change-password-confirm" className="mb-1 block text-sm text-foreground">Confirm new password</label>
          <Input id="change-password-confirm" type="password" autoComplete="new-password" required
            value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <FormStatus message={problem} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !current || !next || !confirm}>
            {busy ? 'Saving…' : 'Change password'}
          </Button>
        </div>
      </form>
    </SlideOver>
  )
}
