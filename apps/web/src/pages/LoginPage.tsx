// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useApp } from '../context/useApp'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { FieldError, FormStatus, RequiredMark } from '../components/ui/FieldError'
import { ThemeToggle } from '../components/layout/ThemeToggle'
import { LicenseFooter } from '../components/layout/LicenseFooter'
import { fieldA11y, focusFirstInvalid, hasErrors, type FieldErrors } from '../lib/formErrors'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validate(form: { emailAddress: string; password: string }): FieldErrors {
  return {
    emailAddress: !form.emailAddress.trim()
      ? 'Enter your email address.'
      : !EMAIL_PATTERN.test(form.emailAddress.trim()) ? 'Enter a valid email address, like name@example.com.' : undefined,
    password: form.password ? undefined : 'Enter your password.',
  }
}

export function LoginPage() {
  const { login, busy, token, sessionEndReason } = useApp()
  const navigate = useNavigate()
  const location = useLocation()
  const formRef = useRef<HTMLFormElement>(null)
  const [form, setForm] = useState({ emailAddress: '', password: '' })
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)

  const from = (location.state as { from?: { pathname: string; search?: string; hash?: string } } | null)?.from
  const destination = from ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}` : '/dashboard'

  if (token) return <Navigate to={destination} replace />

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    const nextErrors = validate(form)
    setErrors(nextErrors)
    if (hasErrors(nextErrors)) {
      // Wait for the aria-invalid attributes to render, then focus the first invalid field.
      requestAnimationFrame(() => focusFirstInvalid(formRef.current))
      return
    }
    try {
      await login(form.emailAddress.trim(), form.password)
      navigate(destination, { replace: true })
    } catch (err) {
      setFormError((err as Error).message)
    }
  }

  function update(field: 'emailAddress' | 'password', value: string) {
    setForm((f) => ({ ...f, [field]: value }))
    // Clear a fixed field's error as the user corrects it.
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: validate({ ...form, [field]: value })[field] }))
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <div className="flex justify-end p-4">
        <ThemeToggle />
      </div>
      <main className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-md space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Agreement Management</h1>
            <p className="mt-1 text-sm text-foreground">Sign in to continue</p>
          </div>

          {sessionEndReason && (
            <p role="status" className="rounded-md border border-warning bg-warning/10 px-3 py-2 text-sm text-foreground">
              {sessionEndReason}
            </p>
          )}

          <form ref={formRef} className="space-y-4" onSubmit={handleSubmit} noValidate>
            <div>
              <label htmlFor="login-email" className="block text-sm text-foreground">
                Email address<RequiredMark />
              </label>
              <Input
                {...fieldA11y('login-email', errors.emailAddress)}
                type="email"
                className="mt-1"
                value={form.emailAddress}
                onChange={(e) => update('emailAddress', e.target.value)}
                autoComplete="email"
                required
              />
              <FieldError fieldId="login-email" message={errors.emailAddress} />
            </div>
            <div>
              <label htmlFor="login-password" className="block text-sm text-foreground">
                Password<RequiredMark />
              </label>
              <Input
                {...fieldA11y('login-password', errors.password)}
                type="password"
                className="mt-1"
                value={form.password}
                onChange={(e) => update('password', e.target.value)}
                autoComplete="current-password"
                required
              />
              <FieldError fieldId="login-password" message={errors.password} />
            </div>

            <FormStatus message={formError} />

            <Button type="submit" disabled={busy} className="w-full">
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </Card>
      </main>
      <LicenseFooter />
    </div>
  )
}
