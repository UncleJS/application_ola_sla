// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../../context/useApp'
import { isAbortError } from '../../lib/api'
import { formatPct, withUnit } from '../../lib/results'
import type { ComplianceCounts, ComplianceDashboard, ComplianceMonth } from '../../lib/types'
import { Select } from '../ui/Select'
import { Sparkline } from '../results/Sparkline'

const PERIODS = [3, 6, 12, 24, 36]
const NO_TEAM = 'No owning team'

const AGREEMENT_COLUMNS = ['Agreement', 'Owning team', 'Compliance', 'Met', 'At risk', 'Breached', 'Trend']
const TEAM_COLUMNS = ['Team', 'Compliance', 'Met', 'At risk', 'Breached']
const BREACH_COLUMNS = ['Period', 'Agreement', 'Measure', 'Version', 'Actual', 'Target', 'Owning team']

function labelVars(columns: string[]) {
  return Object.fromEntries(columns.map((label, i) => [`--label-${i + 1}`, `"${label}"`])) as CSSProperties
}

function trendValues(months: ComplianceMonth[]) {
  return months.map((m) => m.compliancePct)
}

function trendLabel(months: ComplianceMonth[]) {
  if (months.length === 0) return 'Monthly compliance'
  return `Monthly compliance, ${months[0].month} to ${months[months.length - 1].month}`
}

export function CompliancePanel() {
  const { api } = useApp()
  const [months, setMonths] = useState(12)
  const [data, setData] = useState<ComplianceDashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    api.getCompliance(months, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setData(result) })
      .catch((e) => { if (!isAbortError(e)) setError(e instanceof Error ? e.message : 'Failed to load compliance') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [api, months])

  const empty = data != null && data.overall.assessed + data.overall.noTarget === 0

  return (
    <section aria-labelledby="compliance-heading" className="space-y-4 rounded-xl border border-border bg-background-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="compliance-heading" className="font-semibold text-foreground">SLA Compliance</h2>
        <div className="flex items-center gap-2">
          <label htmlFor="compliance-period" className="text-sm text-foreground">Period</label>
          <Select id="compliance-period" className="w-auto" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {PERIODS.map((n) => <option key={n} value={n}>Last {n} months</option>)}
          </Select>
        </div>
      </div>

      {error && <p role="alert" className="rounded-md border border-danger p-3 text-sm text-foreground">{error}</p>}
      {loading && <p role="status" className="py-4 text-center text-sm text-foreground">Loading compliance…</p>}

      {!loading && data && !error && (
        empty ? (
          <p className="text-sm text-foreground">
            No compliance data yet. Compliance appears once results are recorded against measures of approved versions.
          </p>
        ) : (
          <PanelBody data={data} />
        )
      )}
    </section>
  )
}

function PanelBody({ data }: { data: ComplianceDashboard }) {
  const { overall } = data
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-xl border border-border bg-background-panel p-4">
          <div className="text-3xl font-bold text-foreground">{formatPct(overall.compliancePct)}</div>
          <div className="mt-1 text-sm text-foreground">Overall compliance</div>
          <Sparkline className="mt-2" width={140} height={32} values={trendValues(data.months)} reference={100} label={trendLabel(data.months)} />
        </div>
        <Tile label="Met" value={overall.met} border="border-primary" />
        <Tile label="At risk" value={overall.atRisk} border="border-warning" />
        <Tile label="Breached" value={overall.breached} border="border-danger" />
        <Tile label="No target" value={overall.noTarget} border="border-border" />
      </div>

      <div className="space-y-2">
        <h3 id="compliance-agreements-heading" className="text-sm font-semibold text-foreground">By agreement</h3>
        {data.agreements.length === 0 ? (
          <p className="text-sm text-foreground">No agreements with results in this period.</p>
        ) : (
          <div className="table-wrapper" role="region" aria-labelledby="compliance-agreements-heading" tabIndex={0}>
            <table className="data-table text-sm" style={labelVars(AGREEMENT_COLUMNS)}>
              <caption className="sr-only">SLA compliance by agreement, worst first</caption>
              <thead>
                <tr className="border-b border-border text-left">
                  {AGREEMENT_COLUMNS.map((label) => <th key={label} scope="col" className="py-2 pr-4 font-semibold text-foreground">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.agreements.map((a) => (
                  <tr key={a.agreementId} className="hover:bg-background-elevated">
                    <th scope="row" className="py-2 pr-4 text-left font-medium">
                      <Link to={`/agreements/${a.agreementId}`} className="font-mono text-xs text-foreground underline underline-offset-2">{a.agreementCode}</Link>
                      <span className="block text-sm font-normal text-foreground">{a.agreementTitle}</span>
                    </th>
                    <td className="py-2 pr-4">{a.owningTeamName ?? NO_TEAM}</td>
                    <td className="py-2 pr-4 font-mono">{formatPct(a.compliancePct)}</td>
                    <Counts counts={a} />
                    <td className="py-2">
                      <Sparkline values={trendValues(a.trend)} reference={100} label={`${a.agreementCode}: ${trendLabel(a.trend)}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 id="compliance-teams-heading" className="text-sm font-semibold text-foreground">By team</h3>
        {data.teams.length === 0 ? (
          <p className="text-sm text-foreground">No teams with results in this period.</p>
        ) : (
          <div className="table-wrapper" role="region" aria-labelledby="compliance-teams-heading" tabIndex={0}>
            <table className="data-table text-sm" style={labelVars(TEAM_COLUMNS)}>
              <caption className="sr-only">SLA compliance by owning team, worst first</caption>
              <thead>
                <tr className="border-b border-border text-left">
                  {TEAM_COLUMNS.map((label) => <th key={label} scope="col" className="py-2 pr-4 font-semibold text-foreground">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.teams.map((t) => (
                  <tr key={t.owningTeamId ?? 'none'} className="hover:bg-background-elevated">
                    <th scope="row" className="py-2 pr-4 text-left font-medium">{t.owningTeamName ?? NO_TEAM}</th>
                    <td className="py-2 pr-4 font-mono">{formatPct(t.compliancePct)}</td>
                    <Counts counts={t} last />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 id="compliance-breaches-heading" className="text-sm font-semibold text-foreground">Breaches ({data.breaches.length < data.overall.breached ? `latest ${data.breaches.length} of ${data.overall.breached}` : data.breaches.length})</h3>
        {data.breaches.length === 0 ? (
          <p className="text-sm text-foreground">No breaches in this period.</p>
        ) : (
          <div className="table-wrapper" role="region" aria-labelledby="compliance-breaches-heading" tabIndex={0}>
            <table className="data-table text-sm" style={labelVars(BREACH_COLUMNS)}>
              <caption className="sr-only">Most recent breached results</caption>
              <thead>
                <tr className="border-b border-border text-left">
                  {BREACH_COLUMNS.map((label) => <th key={label} scope="col" className="py-2 pr-4 font-semibold text-foreground">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.breaches.map((b) => (
                  <tr key={b.agreementMeasureResultId} className="hover:bg-background-elevated">
                    <th scope="row" className="py-2 pr-4 text-left font-mono text-xs font-medium">{b.periodStart} – {b.periodEnd}</th>
                    <td className="py-2 pr-4">
                      <Link to={`/agreements/${b.agreementId}`} className="font-mono text-xs text-foreground underline underline-offset-2">{b.agreementCode}</Link>
                    </td>
                    <td className="py-2 pr-4">{b.measureName}</td>
                    <td className="py-2 pr-4">
                      <Link to={`/agreements/${b.agreementId}/versions/${b.agreementVersionId}/edit`} className="text-foreground underline underline-offset-2">v{b.versionNumber}</Link>
                    </td>
                    <td className="py-2 pr-4 font-mono">{withUnit(b.actualValue, b.unitSymbol)}</td>
                    <td className="py-2 pr-4 font-mono">{withUnit(b.targetValue, b.unitSymbol)}</td>
                    <td className="py-2">{b.owningTeamName ?? NO_TEAM}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function Counts({ counts, last }: { counts: ComplianceCounts; last?: boolean }) {
  return (
    <>
      <td className="py-2 pr-4 font-mono">{counts.met}</td>
      <td className="py-2 pr-4 font-mono">{counts.atRisk}</td>
      <td className={last ? 'py-2 font-mono' : 'py-2 pr-4 font-mono'}>{counts.breached}</td>
    </>
  )
}

function Tile({ label, value, border }: { label: string; value: number; border: string }) {
  return (
    <div className={`rounded-xl border bg-background-panel p-4 ${border}`}>
      <div className="text-3xl font-bold text-foreground">{value}</div>
      <div className="mt-1 text-sm text-foreground">{label}</div>
    </div>
  )
}
