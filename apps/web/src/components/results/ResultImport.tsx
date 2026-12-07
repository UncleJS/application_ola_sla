// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useId, useRef, useState, type ChangeEvent } from 'react'
import { StatusBadge } from '../data/StatusBadge'
import { Button } from '../ui/Button'
import { FormStatus } from '../ui/FieldError'
import { readCsvFile, trimDecimal } from '../../lib/results'
import type { ResultImportReport } from '../../lib/types'

const PREVIEW_LIMIT = 200

type Props = {
  /** Calls the API: dryRun=true checks only, dryRun=false writes. Throws ApiError on failure. */
  run: (csv: string, dryRun: boolean) => Promise<ResultImportReport>
  /** true for the version-level import (shows a Measure column). */
  showMeasureColumn: boolean
  /** Header-only CSV the user can download as a template. */
  template: string
  templateFileName: string
  /** Called after a successful real import with the number of rows written. */
  onImported: (count: number) => void
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.'
}

/** Upload a CSV, check it with a dry run, then import it. All rows must be valid or nothing is written. */
export function ResultImport({ run, showMeasureColumn, template, templateFileName, onImported }: Props) {
  const fileId = useId()
  const helpId = useId()
  const fileRef = useRef<HTMLInputElement>(null)
  const [csv, setCsv] = useState<string | null>(null)
  const [report, setReport] = useState<ResultImportReport | null>(null)
  const [busy, setBusy] = useState<'checking' | 'importing' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  function reset() {
    setCsv(null)
    setReport(null)
    setProblem(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setSuccess(null)
    setProblem(null)
    setReport(null)
    setCsv(null)
    setBusy('checking')
    try {
      const text = await readCsvFile(file)
      const checked = await run(text, true)
      setCsv(text)
      setReport(checked)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

  async function doImport() {
    if (csv == null || !report?.valid) return
    setProblem(null)
    setBusy('importing')
    try {
      const done = await run(csv, false)
      reset()
      setSuccess(`Imported ${done.imported} ${done.imported === 1 ? 'row' : 'rows'}.`)
      onImported(done.imported)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([template], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = templateFileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const columns = showMeasureColumn
    ? 'measure_name, period_start, period_end, actual_value, notes'
    : 'period_start, period_end, actual_value, notes'
  const shown = report ? report.rows.slice(0, PREVIEW_LIMIT) : []
  const working = busy != null

  return (
    <div className="space-y-3">
      <p id={helpId} className="text-sm text-foreground">
        Columns: <code className="font-mono">{columns}</code>. Dates are yyyy-MM-dd and periods are inclusive. A header row is required,
        with at most 2000 rows. All rows must be valid or nothing is imported.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor={fileId} className="block text-sm font-medium text-foreground">CSV file</label>
          <input
            ref={fileRef}
            id={fileId}
            type="file"
            accept=".csv,text/csv"
            disabled={working}
            aria-describedby={helpId}
            onChange={(event) => void onFile(event)}
            className="mt-1 block text-sm text-foreground"
          />
        </div>
        <Button variant="secondary" onClick={downloadTemplate}>Download template</Button>
      </div>

      <FormStatus message={problem} />
      {success && <p role="status" className="rounded-md border border-primary bg-primary/15 px-3 py-2 text-sm text-foreground">{success}</p>}
      {busy && <p role="status" className="text-sm text-foreground">{busy === 'checking' ? 'Checking…' : 'Importing…'}</p>}

      {report && (
        <div className="space-y-3">
          <p role="status" className="text-sm font-medium text-foreground">
            {report.valid
              ? `${report.rows.length} rows ready to import`
              : `${report.rows.length} rows checked, ${report.problemCount} with problems`}
          </p>
          {report.rows.length > PREVIEW_LIMIT && (
            <p className="text-sm text-foreground">Showing first {PREVIEW_LIMIT} of {report.rows.length} rows</p>
          )}
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full border-collapse text-left text-sm text-foreground">
              <caption className="sr-only">Rows found in the CSV file and any problems with them</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="px-3 py-2">Line</th>
                  {showMeasureColumn && <th scope="col" className="px-3 py-2">Measure</th>}
                  <th scope="col" className="px-3 py-2">Period</th>
                  <th scope="col" className="px-3 py-2">Actual</th>
                  <th scope="col" className="px-3 py-2">Status</th>
                  <th scope="col" className="px-3 py-2">Problems</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.line} className={`border-t border-border align-top ${row.problems.length ? 'bg-danger/10' : ''}`}>
                    <td className="px-3 py-2 font-mono">{row.line}</td>
                    {showMeasureColumn && <td className="px-3 py-2">{row.measureName ?? '—'}</td>}
                    <td className="whitespace-nowrap px-3 py-2 font-mono">{row.periodStart ?? '—'} – {row.periodEnd ?? '—'}</td>
                    <td className="px-3 py-2">{row.actualValue ? trimDecimal(row.actualValue) : '—'}</td>
                    <td className="px-3 py-2">{row.statusCode ? <StatusBadge status={row.statusCode} /> : '—'}</td>
                    <td className="px-3 py-2">
                      {row.problems.length ? (
                        <ul className="list-disc pl-4">
                          {row.problems.map((p, i) => <li key={i}>{p}</li>)}
                        </ul>
                      ) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <Button onClick={() => void doImport()} disabled={working || !report?.valid || report.rows.length === 0}>
          {busy === 'importing' ? 'Importing…' : `Import ${report?.rows.length ?? 0} rows`}
        </Button>
        <Button variant="secondary" onClick={() => { reset(); setSuccess(null) }} disabled={working || (!report && !problem)}>Clear</Button>
      </div>
    </div>
  )
}
