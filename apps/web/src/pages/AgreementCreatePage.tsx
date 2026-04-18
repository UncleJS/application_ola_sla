import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Textarea } from '../components/ui/Textarea'
import { DateOnlyInput } from '../components/ui/DateOnlyInput'
import { ServiceMultiSelect } from '../components/forms/ServiceMultiSelect'

const STEPS = ['Agreement details', 'Initial version']

const emptyForm = {
  // Step 1
  agreementTypeCode: 'SLA',
  agreementCode: '',
  agreementTitle: '',
  clientId: '',
  owningTeamId: '',
  // Step 2
  versionTitle: '',
  summaryOfChanges: '',
  documentBody: '# New agreement\n\nDocument body in markdown.',
  effectiveFrom: '',
  reviewDueDate: '',
  ownerUserId: '',
  accountableUserId: '',
  serviceIds: [] as number[],
}

export function AgreementCreatePage() {
  const { api, bootstrap, setError, reloadBootstrap } = useApp()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [form, setForm] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [codeLoading, setCodeLoading] = useState(false)

  const clients = bootstrap?.masterData?.clients ?? []
  const teams = bootstrap?.masterData?.internalTeams ?? []
  const users = bootstrap?.masterData?.users ?? []

  function patch(updates: Partial<typeof emptyForm>) {
    setForm((f) => ({ ...f, ...updates }))
  }

  const fetchNextCode = useCallback(async (type: 'SLA' | 'OLA') => {
    setCodeLoading(true)
    try {
      const { code } = await api.getNextAgreementCode(type)
      patch({ agreementCode: code })
    } catch {
      // silently ignore — user can type manually
    } finally {
      setCodeLoading(false)
    }
  }, [api])

  // Auto-fetch code on initial mount
  useEffect(() => {
    fetchNextCode(form.agreementTypeCode as 'SLA' | 'OLA')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function validateStep0() {
    if (!form.agreementCode.trim()) return 'Agreement code is required.'
    if (!form.agreementTitle.trim()) return 'Agreement title is required.'
    return null
  }

  function validateStep1() {
    if (!form.accountableUserId) return 'Accountable user is required. Select a user to set the initial RACI Accountable.'
    return null
  }

  function goNext(e: React.FormEvent) {
    e.preventDefault()
    setLocalError(null)
    const err = step === 0 ? validateStep0() : null
    if (err) { setLocalError(err); return }
    setStep(1)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLocalError(null)
    const err = validateStep1()
    if (err) { setLocalError(err); return }

    setBusy(true)
    try {
      const detail = await api.createAgreement({
        agreementTypeCode: form.agreementTypeCode,
        agreementCode: form.agreementCode,
        agreementTitle: form.agreementTitle,
        clientId: form.clientId ? Number(form.clientId) : null,
        owningTeamId: form.owningTeamId ? Number(form.owningTeamId) : null,
        versionTitle: form.versionTitle || `${form.agreementCode} v1`,
        summaryOfChanges: form.summaryOfChanges || null,
        documentBody: form.documentBody || null,
        documentFormatCode: 'MARKDOWN',
        effectiveFrom: form.effectiveFrom || null,
        reviewDueDate: form.reviewDueDate || null,
        ownerUserId: form.ownerUserId ? Number(form.ownerUserId) : null,
        serviceIds: form.serviceIds,
        raciAssignments: [{ roleCode: 'A', userAccountId: Number(form.accountableUserId) }],
      })
      await reloadBootstrap()
      navigate(`/agreements/${detail.agreement.agreementId}`)
    } catch (err) {
      setLocalError((err as Error).message)
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header + stepper */}
      <div>
        <button onClick={() => navigate('/agreements')} className="text-sm text-foreground/60 hover:text-foreground mb-3">
          ← Back to Agreements
        </button>
        <h1 className="text-2xl font-bold text-foreground">New Agreement</h1>
      </div>

      {/* Step indicator */}
      <div className="flex items-center gap-3">
        {STEPS.map((label, i) => (
          <div key={i} className="flex items-center gap-2">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border ${i === step ? 'bg-primary border-primary text-foreground' : i < step ? 'bg-green-800 border-green-600 text-foreground' : 'border-border text-foreground/40'}`}>
              {i < step ? '✓' : i + 1}
            </div>
            <span className={`text-sm ${i === step ? 'text-foreground font-medium' : 'text-foreground/40'}`}>{label}</span>
            {i < STEPS.length - 1 && <span className="text-border mx-1">→</span>}
          </div>
        ))}
      </div>

      {localError && (
        <div className="rounded-lg border border-red-700/60 bg-red-950 px-4 py-3 text-sm text-foreground">
          {localError}
        </div>
      )}

      {/* Step 0 */}
      {step === 0 && (
        <form className="space-y-5 rounded-xl border border-border bg-background-panel p-6" onSubmit={goNext}>
          <h2 className="font-semibold text-foreground">Agreement Details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm text-foreground">
              Type
              <Select
                className="mt-1"
                value={form.agreementTypeCode}
                onChange={(e) => {
                  const t = e.target.value as 'SLA' | 'OLA'
                  patch({ agreementTypeCode: t })
                  fetchNextCode(t)
                }}
              >
                <option value="SLA">SLA — Service Level Agreement</option>
                <option value="OLA">OLA — Operational Level Agreement</option>
              </Select>
            </label>
            <label className="block text-sm text-foreground">
              Agreement code <span className="text-red-400">*</span>
              <Input
                className="mt-1 opacity-70 cursor-not-allowed"
                value={codeLoading ? 'Generating…' : form.agreementCode}
                readOnly
                disabled
                placeholder="Generating…"
              />
            </label>
            <label className="block text-sm text-foreground sm:col-span-2">
              Title <span className="text-red-400">*</span>
              <Input className="mt-1" value={form.agreementTitle} onChange={(e) => patch({ agreementTitle: e.target.value })} placeholder="e.g. IT Infrastructure SLA" />
            </label>
            <label className="block text-sm text-foreground">
              Client
              <Select className="mt-1" value={form.clientId} onChange={(e) => patch({ clientId: e.target.value })}>
                <option value="">None</option>
                {clients.map((c: any) => (
                  <option key={c.clientId} value={c.clientId}>{c.clientName}</option>
                ))}
              </Select>
            </label>
            <label className="block text-sm text-foreground">
              Owning team
              <Select className="mt-1" value={form.owningTeamId} onChange={(e) => patch({ owningTeamId: e.target.value })}>
                <option value="">None</option>
                {teams.map((t: any) => <option key={t.internalTeamId} value={t.internalTeamId}>{t.teamName}</option>)}
              </Select>
            </label>
          </div>
          <div className="flex justify-end">
            <Button type="submit">Next: Initial version →</Button>
          </div>
        </form>
      )}

      {/* Step 1 */}
      {step === 1 && (
        <form className="space-y-5 rounded-xl border border-border bg-background-panel p-6" onSubmit={handleSubmit}>
          <h2 className="font-semibold text-foreground">Initial Version</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm text-foreground sm:col-span-2">
              Version title
              <Input className="mt-1" value={form.versionTitle} onChange={(e) => patch({ versionTitle: e.target.value })} placeholder={`${form.agreementCode} v1`} />
            </label>
            <label className="block text-sm text-foreground">
              Effective from
              <DateOnlyInput className="mt-1" value={form.effectiveFrom} onChange={(v) => patch({ effectiveFrom: v })} />
            </label>
            <label className="block text-sm text-foreground">
              Review due
              <DateOnlyInput className="mt-1" value={form.reviewDueDate} onChange={(v) => patch({ reviewDueDate: v })} />
            </label>
            <label className="block text-sm text-foreground">
              Owner
              <Select className="mt-1" value={form.ownerUserId} onChange={(e) => patch({ ownerUserId: e.target.value })}>
                <option value="">None</option>
                {users.map((u: any) => <option key={u.userAccountId} value={u.userAccountId}>{u.fullName}</option>)}
              </Select>
            </label>
            <label className="block text-sm text-foreground">
              Accountable <span className="text-red-400">*</span>
              <Select
                className={`mt-1 ${!form.accountableUserId ? 'border-red-500/60' : ''}`}
                value={form.accountableUserId}
                onChange={(e) => patch({ accountableUserId: e.target.value })}
              >
                <option value="">— select user (required) —</option>
                {users.map((u: any) => <option key={u.userAccountId} value={u.userAccountId}>{u.fullName}</option>)}
              </Select>
              {users.length === 0 && (
                <p className="mt-1 text-xs text-amber-400">No users found. Create a user in Master Data → Users first.</p>
              )}
            </label>
            <label className="block text-sm text-foreground sm:col-span-2">
              Services
              <div className="mt-1">
                <ServiceMultiSelect value={form.serviceIds} onChange={(ids) => patch({ serviceIds: ids })} />
              </div>
            </label>
            <label className="block text-sm text-foreground sm:col-span-2">
              Change summary
              <Textarea className="mt-1" value={form.summaryOfChanges} onChange={(e) => patch({ summaryOfChanges: e.target.value })} placeholder="Describe what this version covers…" />
            </label>
            <label className="block text-sm text-foreground sm:col-span-2">
              Document body (Markdown)
              <Textarea className="mt-1 min-h-56 font-mono text-xs" value={form.documentBody} onChange={(e) => patch({ documentBody: e.target.value })} />
            </label>
          </div>
          <div className="flex items-center gap-3 justify-between">
            <button type="button" onClick={() => setStep(0)} className="text-sm text-foreground/60 hover:text-foreground">← Back</button>
            <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create Draft'}</Button>
          </div>
        </form>
      )}
    </div>
  )
}
