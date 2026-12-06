// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../context/useApp'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Textarea } from '../components/ui/Textarea'
import { DateOnlyInput } from '../components/ui/DateOnlyInput'
import { FieldError, FormStatus, RequiredMark } from '../components/ui/FieldError'
import { ServiceMultiSelect } from '../components/forms/ServiceMultiSelect'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { isAbortError } from '../lib/api'
import { dateOnlyError } from '../lib/format'
import { fieldA11y, focusFirstInvalid, hasErrors, type FieldErrors } from '../lib/formErrors'

const emptyForm = {
  agreementTypeCode: 'SLA',
  agreementCode: '',
  agreementTitle: '',
  clientId: '',
  owningTeamId: '',
  versionTitle: '',
  summaryOfChanges: '',
  documentBody: '# New agreement\n\nDocument body in markdown.',
  effectiveFrom: '',
  reviewDueDate: '',
  ownerTeamId: '',
  accountableTeamId: '',
  serviceIds: [] as number[],
}

export function AgreementCreatePage() {
  const { api, bootstrap, user, isAdmin, reloadBootstrap } = useApp()
  const navigate = useNavigate()
  const formRef = useRef<HTMLFormElement>(null)
  const [form, setForm] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [codeState, setCodeState] = useState<'loading' | 'generated' | 'failed'>('loading')
  const [dirty, setDirty] = useState(false)
  // Each code request gets a sequence number; only the latest one may write the result.
  const codeRequest = useRef(0)
  const codeAbort = useRef<AbortController | null>(null)

  const { guard, bypass } = useUnsavedChangesGuard(dirty)

  const clients = bootstrap?.masterData?.clients ?? []
  const teams = bootstrap?.masterData?.internalTeams ?? []
  // Non-admins may only create agreements owned by their own team (the server enforces it).
  const ownTeamId: number | null = (bootstrap?.currentUser ?? user)?.internalTeamId ?? null
  const owningTeamOptions = isAdmin ? teams : teams.filter((t) => t.internalTeamId === ownTeamId)
  const owningTeamValue = isAdmin ? form.owningTeamId : (ownTeamId != null ? String(ownTeamId) : '')

  function patch(updates: Partial<typeof emptyForm>) {
    setForm((f) => ({ ...f, ...updates }))
    setDirty(true)
  }

  const fetchNextCode = useCallback(async (type: 'SLA' | 'OLA') => {
    const seq = ++codeRequest.current
    codeAbort.current?.abort()
    const controller = new AbortController()
    codeAbort.current = controller
    setCodeState('loading')
    try {
      const { code } = await api.getNextAgreementCode(type, controller.signal)
      if (seq !== codeRequest.current) return
      setForm((f) => ({ ...f, agreementCode: code }))
      setCodeState('generated')
    } catch (e) {
      if (isAbortError(e) || seq !== codeRequest.current) return
      // Generation failed: let the user type a code instead.
      setCodeState('failed')
    }
  }, [api])

  useEffect(() => {
    void fetchNextCode(emptyForm.agreementTypeCode as 'SLA' | 'OLA')
    return () => codeAbort.current?.abort()
  }, [fetchNextCode])

  function validate(values: typeof emptyForm): FieldErrors {
    return {
      owningTeamId: isAdmin || ownTeamId != null ? undefined : 'Your account is not in a team, so you cannot create agreements. Ask an administrator to assign you to a team.',
      agreementCode: values.agreementCode.trim() ? undefined : 'Enter an agreement code.',
      agreementTitle: values.agreementTitle.trim() ? undefined : 'Enter a title.',
      effectiveFrom: dateOnlyError(values.effectiveFrom) || undefined,
      reviewDueDate: dateOnlyError(values.reviewDueDate) || undefined,
      accountableTeamId: values.accountableTeamId ? undefined : 'Select the accountable team (sets the initial RACI Accountable).',
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    const nextErrors = validate(form)
    setErrors(nextErrors)
    if (hasErrors(nextErrors)) {
      formRef.current?.checkValidity() // lets the date fields show their own messages
      requestAnimationFrame(() => focusFirstInvalid(formRef.current))
      return
    }

    setBusy(true)
    try {
      const detail = await api.createAgreement({
        agreementTypeCode: form.agreementTypeCode,
        agreementCode: form.agreementCode.trim(),
        agreementTitle: form.agreementTitle.trim(),
        clientId: form.clientId ? Number(form.clientId) : null,
        owningTeamId: owningTeamValue ? Number(owningTeamValue) : null,
        versionTitle: form.versionTitle || `${form.agreementCode} v1`,
        summaryOfChanges: form.summaryOfChanges || null,
        documentBody: form.documentBody || null,
        documentFormatCode: 'MARKDOWN',
        effectiveFrom: form.effectiveFrom || null,
        reviewDueDate: form.reviewDueDate || null,
        ownerTeamId: form.ownerTeamId ? Number(form.ownerTeamId) : null,
        serviceIds: form.serviceIds,
        raciAssignments: [{ roleCode: 'A', internalTeamId: Number(form.accountableTeamId) }],
      })
      await reloadBootstrap()
      bypass()
      navigate(`/agreements/${detail.agreement.agreementId}/versions/${detail.versions[0].agreementVersionId}/edit`)
    } catch (err) {
      setFormError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const fieldClass = 'block text-sm text-foreground'

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link to="/agreements" className="mb-3 inline-block text-sm text-foreground underline-offset-2 hover:underline">
          ← Back to Agreements
        </Link>
        <h1 className="text-2xl font-bold text-foreground">New Agreement</h1>
      </div>

      <form ref={formRef} className="space-y-5 rounded-xl border border-border bg-background-panel p-6" onSubmit={handleSubmit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="create-type" className={fieldClass}>Type</label>
            <Select
              id="create-type"
              className="mt-1"
              value={form.agreementTypeCode}
              onChange={(e) => {
                const t = e.target.value as 'SLA' | 'OLA'
                patch({ agreementTypeCode: t })
                void fetchNextCode(t)
              }}
            >
              <option value="SLA">SLA — Service Level Agreement</option>
              <option value="OLA">OLA — Operational Level Agreement</option>
            </Select>
          </div>
          <div>
            <label htmlFor="create-code" className={fieldClass}>Agreement code<RequiredMark /></label>
            <Input
              {...fieldA11y('create-code', errors.agreementCode, 'create-code-hint')}
              className="mt-1 font-mono"
              value={codeState === 'loading' ? '' : form.agreementCode}
              readOnly={codeState !== 'failed'}
              aria-readonly={codeState !== 'failed'}
              required
              placeholder={codeState === 'loading' ? 'Generating…' : 'e.g. SLA-0001'}
              onChange={(e) => patch({ agreementCode: e.target.value })}
            />
            <p id="create-code-hint" className="mt-1 text-xs text-foreground">
              {codeState === 'loading' && 'Generating the next code…'}
              {codeState === 'generated' && 'Generated automatically.'}
              {codeState === 'failed' && 'Could not generate a code. Type one instead.'}
            </p>
            <FieldError fieldId="create-code" message={errors.agreementCode} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="create-title" className={fieldClass}>Title<RequiredMark /></label>
            <Input
              {...fieldA11y('create-title', errors.agreementTitle)}
              className="mt-1"
              required
              value={form.agreementTitle}
              onChange={(e) => patch({ agreementTitle: e.target.value })}
              placeholder="e.g. IT Infrastructure SLA"
            />
            <FieldError fieldId="create-title" message={errors.agreementTitle} />
          </div>
          <div>
            <label htmlFor="create-client" className={fieldClass}>Client</label>
            <Select id="create-client" className="mt-1" value={form.clientId} onChange={(e) => patch({ clientId: e.target.value })}>
              <option value="">None</option>
              {clients.map((c) => (
                <option key={c.clientId} value={c.clientId}>{c.clientName}</option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="create-owning-team" className={fieldClass}>Owning team{!isAdmin && <RequiredMark />}</label>
            <Select
              {...fieldA11y('create-owning-team', errors.owningTeamId, isAdmin ? undefined : 'create-owning-team-hint')}
              className="mt-1"
              value={owningTeamValue}
              onChange={(e) => patch({ owningTeamId: e.target.value })}
              disabled={!isAdmin && owningTeamOptions.length === 1}
            >
              {(isAdmin || owningTeamOptions.length === 0) && <option value="">None</option>}
              {owningTeamOptions.map((t) => <option key={t.internalTeamId} value={t.internalTeamId}>{t.teamName}</option>)}
            </Select>
            {!isAdmin && (
              <p id="create-owning-team-hint" className="mt-1 text-xs text-foreground">New agreements are owned by your own team.</p>
            )}
            <FieldError fieldId="create-owning-team" message={errors.owningTeamId} />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="create-version-title" className={fieldClass}>Version title</label>
            <Input id="create-version-title" className="mt-1" value={form.versionTitle} onChange={(e) => patch({ versionTitle: e.target.value })} placeholder={`${form.agreementCode} v1`} />
          </div>
          <div>
            <label htmlFor="create-effective-from" className={fieldClass}>Effective from (yyyy-MM-dd)</label>
            <DateOnlyInput id="create-effective-from" className="mt-1" value={form.effectiveFrom} onChange={(v) => patch({ effectiveFrom: v })} />
          </div>
          <div>
            <label htmlFor="create-review-due" className={fieldClass}>Review due (yyyy-MM-dd)</label>
            <DateOnlyInput id="create-review-due" className="mt-1" value={form.reviewDueDate} onChange={(v) => patch({ reviewDueDate: v })} />
          </div>
          <div>
            <label htmlFor="create-owner-team" className={fieldClass}>Owner Team</label>
            <Select id="create-owner-team" className="mt-1" value={form.ownerTeamId} onChange={(e) => patch({ ownerTeamId: e.target.value })}>
              <option value="">None</option>
              {teams.map((t) => <option key={t.internalTeamId} value={t.internalTeamId}>{t.teamName}</option>)}
            </Select>
          </div>
          <div>
            <label htmlFor="create-accountable-team" className={fieldClass}>Accountable Team<RequiredMark /></label>
            <Select
              {...fieldA11y('create-accountable-team', errors.accountableTeamId, teams.length === 0 ? 'create-no-teams' : undefined)}
              className="mt-1"
              required
              value={form.accountableTeamId}
              onChange={(e) => patch({ accountableTeamId: e.target.value })}
            >
              <option value="">— select team —</option>
              {teams.map((t) => <option key={t.internalTeamId} value={t.internalTeamId}>{t.teamName}</option>)}
            </Select>
            {teams.length === 0 && (
              <p id="create-no-teams" className="mt-1 text-xs text-foreground">No teams found. Create a team in Master Data → Teams first.</p>
            )}
            <FieldError fieldId="create-accountable-team" message={errors.accountableTeamId} />
          </div>
          <div className="sm:col-span-2">
            <span id="create-services-label" className={fieldClass}>Services</span>
            <div className="mt-1">
              <ServiceMultiSelect labelledBy="create-services-label" value={form.serviceIds} onChange={(ids) => patch({ serviceIds: ids })} />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="create-summary" className={fieldClass}>Change summary</label>
            <Textarea id="create-summary" className="mt-1" value={form.summaryOfChanges} onChange={(e) => patch({ summaryOfChanges: e.target.value })} placeholder="Describe what this version covers…" />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="create-body" className={fieldClass}>Document body (Markdown)</label>
            <Textarea id="create-body" className="mt-1 min-h-56 font-mono text-xs" value={form.documentBody} onChange={(e) => patch({ documentBody: e.target.value })} />
          </div>
        </div>

        <FormStatus message={formError} />

        <div className="flex justify-end">
          <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create Draft'}</Button>
        </div>
      </form>
      {guard}
    </div>
  )
}
