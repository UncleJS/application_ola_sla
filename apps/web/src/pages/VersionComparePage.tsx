// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeftRight } from 'lucide-react'
import { useApp } from '../context/useApp'
import { StatusBadge } from '../components/data/StatusBadge'
import { Button } from '../components/ui/Button'
import { Select } from '../components/ui/Select'
import { ApiError, isAbortError } from '../lib/api'
import { defaultCompareIds, describeItemChange, foldDiff, type NumberedLine } from '../lib/compare'
import type { ComparePartyItem, CompareRaciItem, FieldChange, ListDiff, VersionComparison, VersionList } from '../lib/types'

const optionalId = (value: string | null) => (value && /^\d+$/.test(value) ? Number(value) : null)

/** Compare two versions of an agreement: fields, services, parties, RACI, measures and the document. */
export function VersionComparePage() {
  const { id } = useParams<{ id: string }>()
  const agreementId = Number(id)
  const { api } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const [detail, setDetail] = useState<VersionList | null>(null)
  const [comparison, setComparison] = useState<VersionComparison | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    // Another agreement: drop everything from the previous one first.
    setDetail(null)
    setComparison(null)
    setProblem(null)
    setLoading(true)
    api.listVersions(agreementId, controller.signal)
      .then(setDetail)
      .catch((e) => {
        if (isAbortError(e)) return
        setProblem((e as Error).message)
        setLoading(false)
      })
    return () => controller.abort()
  }, [api, agreementId])

  const versions = useMemo(() => [...(detail?.versions ?? [])].sort((a, b) => b.versionNumber - a.versionNumber), [detail])
  const requestedFrom = optionalId(searchParams.get('from'))
  const requestedTo = optionalId(searchParams.get('to'))
  const ids = useMemo(() => (detail ? defaultCompareIds(detail.versions, requestedTo, requestedFrom) : null), [detail, requestedFrom, requestedTo])

  useEffect(() => {
    if (!detail) return
    if (!ids) {
      setComparison(null)
      setProblem(detail.versions.length < 2
        ? 'This agreement has only one version, so there is nothing to compare.'
        : 'Choose two different versions of this agreement to compare.')
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setProblem(null)
    api.compareVersions(agreementId, ids.from, ids.to, controller.signal)
      .then((result) => {
        setComparison(result)
        setLoading(false)
      })
      .catch((e) => {
        if (isAbortError(e)) return
        setComparison(null)
        setProblem(e instanceof ApiError ? e.message : (e as Error).message)
        setLoading(false)
      })
    return () => controller.abort()
  }, [api, agreementId, detail, ids])

  function choose(side: 'from' | 'to', value: string) {
    const next = { from: String(ids?.from ?? ''), to: String(ids?.to ?? ''), [side]: value }
    setSearchParams(next, { replace: true })
  }

  const code = detail?.agreement.agreementCode

  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <li><Link to="/agreements" className="underline-offset-2 hover:underline">Agreements</Link></li>
          <li aria-hidden="true">→</li>
          <li><Link to={`/agreements/${agreementId}`} className="underline-offset-2 hover:underline">{code ?? `#${agreementId}`}</Link></li>
          <li aria-hidden="true">→</li>
          <li><span aria-current="page" className="font-medium">Compare versions</span></li>
        </ol>
      </nav>

      <h1 className="text-xl font-bold text-foreground">Compare versions{code ? ` · ${code}` : ''}</h1>

      {versions.length >= 2 && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background-panel p-4">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="compare-from" className="mb-1 block text-sm text-foreground">From</label>
            <Select id="compare-from" value={ids?.from ?? ''} onChange={(e) => choose('from', e.target.value)}>
              {!ids && <option value="" disabled>Choose a version…</option>}
              {versions.map((v) => (
                <option key={v.agreementVersionId} value={v.agreementVersionId}>v{v.versionNumber} · {v.versionTitle} ({v.statusCode})</option>
              ))}
            </Select>
          </div>
          <Button
            variant="secondary"
            aria-label="Swap the two versions"
            disabled={!ids}
            onClick={() => ids && setSearchParams({ from: String(ids.to), to: String(ids.from) }, { replace: true })}
          >
            <ArrowLeftRight aria-hidden="true" className="h-4 w-4" />
          </Button>
          <div className="min-w-[200px] flex-1">
            <label htmlFor="compare-to" className="mb-1 block text-sm text-foreground">To</label>
            <Select id="compare-to" value={ids?.to ?? ''} onChange={(e) => choose('to', e.target.value)}>
              {!ids && <option value="" disabled>Choose a version…</option>}
              {versions.map((v) => (
                <option key={v.agreementVersionId} value={v.agreementVersionId}>v{v.versionNumber} · {v.versionTitle} ({v.statusCode})</option>
              ))}
            </Select>
          </div>
        </div>
      )}

      {problem && <p role="alert" className="rounded-md border border-danger bg-danger/10 px-3 py-2 text-sm text-foreground">{problem}</p>}
      {loading && !problem && <p role="status" className="text-sm text-foreground">Comparing…</p>}
      {comparison && !loading && <ComparisonView comparison={comparison} />}
    </div>
  )
}

function ComparisonView({ comparison: c }: { comparison: VersionComparison }) {
  const listEmpty = (diff: ListDiff<unknown>) => diff.added.length + diff.removed.length + diff.changed.length === 0
  const nothing =
    c.fields.length === 0 &&
    c.services.added.length + c.services.removed.length === 0 &&
    listEmpty(c.parties) &&
    listEmpty(c.raci) &&
    c.measures.added.length + c.measures.removed.length + c.measures.changed.length === 0 &&
    c.document.added + c.document.removed === 0 &&
    !c.document.tooLarge

  return (
    <div className="space-y-6">
      <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
        Changes from <strong>v{c.from.versionNumber}</strong> <StatusBadge status={c.from.statusCode} />
        to <strong>v{c.to.versionNumber}</strong> <StatusBadge status={c.to.statusCode} />
      </p>
      {nothing && <p role="status" className="text-sm text-foreground">The two versions have the same content.</p>}

      {c.fields.length > 0 && (
        <Section title="Version details">
          <FieldTable fields={c.fields} />
        </Section>
      )}

      {c.services.added.length + c.services.removed.length > 0 && (
        <Section title="Services">
          <ChangeList added={c.services.added} removed={c.services.removed} />
        </Section>
      )}

      {!listEmpty(c.parties) && (
        <Section title="Parties">
          <ChangeList
            added={c.parties.added.map((p) => `${p.party} as ${p.roleLabel}${p.notes ? ` (${p.notes})` : ''}`)}
            removed={c.parties.removed.map((p) => `${p.party} as ${p.roleLabel}${p.notes ? ` (${p.notes})` : ''}`)}
            changed={c.parties.changed.map((p) => `${p.to.party} as ${p.to.roleLabel}: ${describeItemChange<ComparePartyItem>(p.from, p.to, PARTY_FIELDS).join(', ')}`)}
          />
        </Section>
      )}

      {!listEmpty(c.raci) && (
        <Section title="RACI">
          <RaciChanges diff={c.raci} />
        </Section>
      )}

      {c.measures.added.length + c.measures.removed.length + c.measures.changed.length > 0 && (
        <Section title="Measures">
          <ChangeList added={c.measures.added} removed={c.measures.removed} />
          {c.measures.changed.map((m) => (
            <div key={m.measureName} className="mt-4 rounded-md border border-border p-3">
              <h4 className="mb-2 text-sm font-semibold text-foreground">Changed: {m.measureName}</h4>
              {m.fields.length > 0 && <FieldTable fields={m.fields} />}
              {!listEmpty(m.raci) && (
                <div className="mt-2">
                  <p className="text-xs font-medium text-foreground">RACI</p>
                  <RaciChanges diff={m.raci} />
                </div>
              )}
            </div>
          ))}
          {c.measures.unchanged > 0 && (
            <p className="mt-3 text-xs text-foreground">{c.measures.unchanged} unchanged {c.measures.unchanged === 1 ? 'measure' : 'measures'}.</p>
          )}
        </Section>
      )}

      <Section title={`Document${c.document.tooLarge ? '' : ` (+${c.document.added} −${c.document.removed} lines)`}`}>
        <DocumentDiff document={c.document} />
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-background-panel p-5">
      <h2 className="mb-3 font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

function FieldTable({ fields }: { fields: FieldChange[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm text-foreground">
        <thead>
          <tr className="border-b border-border text-xs">
            <th scope="col" className="py-1 pr-3 font-medium">Field</th>
            <th scope="col" className="py-1 pr-3 font-medium">Before</th>
            <th scope="col" className="py-1 font-medium">After</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.field} className="border-b border-border align-top last:border-0">
              <th scope="row" className="py-1.5 pr-3 font-medium">{f.label}</th>
              <td className="whitespace-pre-wrap break-words py-1.5 pr-3 line-through decoration-danger">{f.from ?? '—'}</td>
              <td className="whitespace-pre-wrap break-words py-1.5">{f.to ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ChangeList({ added, removed, changed = [] }: { added: string[]; removed: string[]; changed?: string[] }) {
  if (added.length + removed.length + changed.length === 0) return null
  return (
    <ul className="space-y-1 text-sm text-foreground">
      {added.map((item, i) => <li key={`a${i}`}><Marker op="add" />{item}</li>)}
      {removed.map((item, i) => <li key={`r${i}`}><Marker op="remove" />{item}</li>)}
      {changed.map((item, i) => <li key={`c${i}`}><Marker op="change" />{item}</li>)}
    </ul>
  )
}

const PARTY_FIELDS: [keyof ComparePartyItem, string][] = [['roleLabel', 'role'], ['notes', 'notes']]
const RACI_FIELDS: [keyof CompareRaciItem, string][] = [['role', 'role'], ['notes', 'notes']]

function RaciChanges({ diff }: { diff: ListDiff<CompareRaciItem> }) {
  const label = (r: CompareRaciItem) => `${r.role}: ${r.target}${r.notes ? ` (${r.notes})` : ''}`
  return (
    <ChangeList
      added={diff.added.map(label)}
      removed={diff.removed.map(label)}
      changed={diff.changed.map((r) => `${r.to.role}: ${r.to.target}: ${describeItemChange<CompareRaciItem>(r.from, r.to, RACI_FIELDS).join(', ')}`)}
    />
  )
}

const MARKERS = {
  add: { sign: '+', label: 'Added', className: 'border-primary bg-primary/15' },
  remove: { sign: '−', label: 'Removed', className: 'border-danger bg-danger/10' },
  change: { sign: '~', label: 'Changed', className: 'border-warning bg-warning/10' },
} as const

function Marker({ op }: { op: keyof typeof MARKERS }) {
  const marker = MARKERS[op]
  return (
    <span className={`mr-2 inline-block w-5 rounded border text-center font-mono text-xs ${marker.className}`}>
      <span aria-hidden="true">{marker.sign}</span>
      <span className="sr-only">{marker.label}:</span>
    </span>
  )
}

function DocumentDiff({ document }: { document: VersionComparison['document'] }) {
  const segments = useMemo(() => foldDiff(document.lines), [document.lines])
  const [opened, setOpened] = useState<Set<number>>(new Set())
  // After expanding a fold, focus moves to its first line (the button is gone).
  const focusRow = useRef<HTMLTableRowElement | null>(null)
  const [focusSegment, setFocusSegment] = useState<number | null>(null)
  useEffect(() => {
    if (focusSegment != null) focusRow.current?.focus()
  }, [focusSegment])

  if (document.tooLarge) {
    return <p className="text-sm text-foreground">The documents are too large, or differ too much, to show a line-by-line comparison.</p>
  }
  if (document.lines.length === 0) return <p className="text-sm text-foreground">Neither version has a document body.</p>
  if (document.added + document.removed === 0) return <p className="text-sm text-foreground">The document is unchanged.</p>

  return (
    <div className="overflow-x-auto rounded-md border border-border font-mono text-xs text-foreground">
      <table className="w-full border-collapse">
        <caption className="sr-only">Line changes in the document. Removed lines are marked minus, added lines plus.</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Old line</th>
            <th scope="col">New line</th>
            <th scope="col">Change</th>
            <th scope="col">Text</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((segment, index) =>
            segment.kind === 'skip' && !opened.has(index) ? (
              <tr key={index} className="bg-muted/40">
                <td colSpan={4} className="px-2 py-1 text-center">
                  <button
                    type="button"
                    className="underline-offset-2 hover:underline"
                    onClick={() => {
                      setOpened((prev) => new Set(prev).add(index))
                      setFocusSegment(index)
                    }}
                  >
                    Show {segment.lines.length} unchanged lines
                  </button>
                </td>
              </tr>
            ) : (
              segment.lines.map((line, i) => (
                <DiffRow key={`${index}-${i}`} line={line} rowRef={i === 0 && index === focusSegment ? focusRow : undefined} />
              ))
            ),
          )}
        </tbody>
      </table>
    </div>
  )
}

function DiffRow({ line, rowRef }: { line: NumberedLine; rowRef?: React.Ref<HTMLTableRowElement> }) {
  const tone = line.op === 'add' ? 'bg-primary/15' : line.op === 'remove' ? 'bg-danger/10' : ''
  const sign = line.op === 'add' ? '+' : line.op === 'remove' ? '−' : ' '
  return (
    <tr ref={rowRef} tabIndex={rowRef ? -1 : undefined} className={`${tone} focus:outline focus:outline-2 focus:outline-primary`}>
      <td className="w-10 select-none border-r border-border px-2 text-right align-top">{line.fromLine ?? ''}</td>
      <td className="w-10 select-none border-r border-border px-2 text-right align-top">{line.toLine ?? ''}</td>
      <td className="w-5 select-none px-1 text-center align-top">
        <span aria-hidden="true">{sign}</span>
        {line.op !== 'equal' && <span className="sr-only">{line.op === 'add' ? 'Added' : 'Removed'}</span>}
      </td>
      <td className="whitespace-pre-wrap break-words pr-2">{line.text || ' '}</td>
    </tr>
  )
}
