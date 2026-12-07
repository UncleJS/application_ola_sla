// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useState } from 'react'
import { Download } from 'lucide-react'
import { useApp } from '../../context/useApp'
import { ApiError, type ExportFormat } from '../../lib/api'
import { saveBlob } from '../../lib/download'
import { useToast } from '../feedback/toastContext'
import { Button } from '../ui/Button'

const FORMATS: { format: ExportFormat; label: string; title: string }[] = [
  { format: 'md', label: 'Export Markdown', title: 'Download this version as a Markdown file' },
  { format: 'html', label: 'Export HTML', title: 'Download this version as a standalone HTML page (printable)' },
]

type Props = { versionId: number }

/** Download buttons for the version export (Markdown or HTML) for people without an account. */
export function ExportButtons({ versionId }: Props) {
  const { api } = useApp()
  const { notify } = useToast()
  const [busy, setBusy] = useState<ExportFormat | null>(null)
  const [status, setStatus] = useState('')

  async function exportAs(format: ExportFormat, label: string) {
    if (busy) return
    setBusy(format)
    setStatus(`Preparing ${label.replace('Export ', '')} export…`)
    try {
      const { blob, fileName } = await api.exportVersion(versionId, format)
      saveBlob(blob, fileName)
      setStatus(`Downloaded ${fileName}.`)
    } catch (error) {
      const message = error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.'
      notify(`Export failed: ${message}`, 'error')
      setStatus(`Export failed: ${message}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Export this version">
      {FORMATS.map(({ format, label, title }) => (
        <Button
          key={format}
          variant="secondary"
          title={title}
          disabled={busy !== null}
          aria-busy={busy === format}
          onClick={() => void exportAs(format, label)}
          className="inline-flex items-center gap-1.5"
        >
          <Download aria-hidden="true" className="size-4" />
          {busy === format ? 'Exporting…' : label}
        </Button>
      ))}
      <span className="sr-only" role="status" aria-live="polite">{status}</span>
    </div>
  )
}
