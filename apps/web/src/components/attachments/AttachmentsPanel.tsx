// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { useApp } from '../../context/useApp'
import { ApiError, isAbortError } from '../../lib/api'
import { acceptAttribute, formatBytes, uploadProblem } from '../../lib/attachments'
import { formatLocalDateTime } from '../../lib/format'
import type { Attachment, AttachmentList } from '../../lib/types'
import { useToast } from '../feedback/toastContext'
import { ConfirmDialog } from '../layout/ConfirmDialog'
import { Button } from '../ui/Button'
import { Textarea } from '../ui/Textarea'

const REASON_MAX = 255

type Props = {
  /** Render with `key={versionId}` so a version change starts with fresh state (and no in-flight work). */
  versionId: number
  /** Id of the heading that labels the section; defaults to an internal one. */
  headingId?: string
}

function messageOf(error: unknown) {
  return error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.'
}

export function AttachmentsPanel({ versionId, headingId }: Props) {
  const { api } = useApp()
  const { notify } = useToast()
  const ids = useId()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const reasonId = `${ids}-reason`

  const [data, setData] = useState<AttachmentList | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [archiveTarget, setArchiveTarget] = useState<Attachment | null>(null)
  const [reason, setReason] = useState('')

  const reload = useCallback(() => setReloadKey((k) => k + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    api
      .listAttachments(versionId, controller.signal, { includeArchived: showArchived })
      .then((result) => {
        setData(result)
        setLoadError(null)
      })
      .catch((error) => {
        if (isAbortError(error)) return
        setLoadError(messageOf(error))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [api, versionId, showArchived, reloadKey])

  const items = data?.items ?? []
  const canUpload = data?.canUpload === true
  const headingRef = headingId ?? `${ids}-heading`

  async function onFileChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // allow choosing the same file again
    if (!file || !data || busy) return
    const problem = uploadProblem(file, data.maxSizeBytes, data.allowedExtensions)
    if (problem) {
      notify(problem, 'error')
      setStatus(problem)
      return
    }
    setBusy(true)
    setStatus(`Uploading ${file.name}…`)
    try {
      await api.uploadAttachment(versionId, file)
      notify(`Uploaded ${file.name}`, 'success')
      setStatus(`Uploaded ${file.name}.`)
      reload()
    } catch (error) {
      const message = messageOf(error)
      notify(message, 'error')
      setStatus(`Upload failed: ${message}`)
    } finally {
      setBusy(false)
    }
  }

  async function download(item: Attachment) {
    if (busy) return
    setBusy(true)
    setStatus(`Downloading ${item.fileName}…`)
    try {
      const blob = await api.downloadAttachment(item.agreementAttachmentId)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = item.fileName
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Some browsers start the download asynchronously; revoke afterwards.
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setStatus(`Downloaded ${item.fileName}.`)
    } catch (error) {
      const message = messageOf(error)
      notify(message, 'error')
      setStatus(`Download failed: ${message}`)
    } finally {
      setBusy(false)
    }
  }

  async function confirmArchive() {
    if (!archiveTarget) return
    const target = archiveTarget
    setBusy(true)
    try {
      await api.archiveAttachment(target.agreementAttachmentId, reason.trim() || null)
      notify(`Archived ${target.fileName}`, 'success')
      setStatus(`Archived ${target.fileName}.`)
      reload()
    } catch (error) {
      notify(messageOf(error), 'error')
    } finally {
      setArchiveTarget(null)
      setReason('')
      setBusy(false)
    }
  }

  async function restore(item: Attachment) {
    setBusy(true)
    try {
      await api.restoreAttachment(item.agreementAttachmentId)
      notify(`Restored ${item.fileName}`, 'success')
      setStatus(`Restored ${item.fileName}.`)
      reload()
    } catch (error) {
      notify(messageOf(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 text-foreground" aria-labelledby={headingRef} role="group">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived
        </label>
        {canUpload && data && (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              tabIndex={-1}
              aria-label="Choose a file to upload"
              accept={acceptAttribute(data.allowedExtensions)}
              onChange={(e) => void onFileChosen(e)}
            />
            <Button variant="secondary" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              {busy ? 'Working…' : 'Upload file'}
            </Button>
          </div>
        )}
      </div>

      {canUpload && data && (
        <p className="text-xs">
          Allowed: {data.allowedExtensions.join(', ')}. Maximum size {formatBytes(data.maxSizeBytes)}.
        </p>
      )}
      <p role="status" aria-live="polite" className="min-h-4 text-sm">{status}</p>

      {loadError && <p role="alert" className="rounded-md border border-danger bg-danger/10 px-3 py-2 text-sm">{loadError}</p>}
      {loading && !data && <p role="status" className="text-sm">Loading attachments…</p>}

      {data && items.length === 0 && <p className="text-sm">No attachments yet.</p>}
      {items.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Attachments for this version</caption>
            <thead className="bg-muted">
              <tr>
                <th scope="col" className="px-3 py-2">File</th>
                <th scope="col" className="px-3 py-2">Size</th>
                <th scope="col" className="px-3 py-2">Uploaded by</th>
                <th scope="col" className="px-3 py-2">Uploaded at</th>
                {canUpload && <th scope="col" className="px-3 py-2">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const archived = item.archivedAt != null
                return (
                  <tr key={item.agreementAttachmentId} className={`border-t border-border align-top ${archived ? 'bg-muted' : ''}`}>
                    <td className="px-3 py-2">
                      {archived && !canUpload ? (
                        // Only admins and the owning team may download archived files.
                        <span className="break-all font-medium">{item.fileName}</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Download ${item.fileName}`}
                          className="break-all text-left font-medium underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2"
                          onClick={() => void download(item)}
                        >
                          {item.fileName}
                        </button>
                      )}
                      {archived && (
                        <p className="mt-1 italic">Archived {formatLocalDateTime(item.archivedAt)} — {item.archivedReason ?? 'no reason given'}</p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{formatBytes(item.sizeBytes)}</td>
                    <td className="px-3 py-2">{item.uploadedByName ?? `user#${item.uploadedByUserId}`}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{formatLocalDateTime(item.uploadedAt)}</td>
                    {canUpload && (
                      <td className="px-3 py-2">
                        {archived ? (
                          <Button variant="secondary" disabled={busy} aria-label={`Restore ${item.fileName}`} onClick={() => void restore(item)}>Restore</Button>
                        ) : (
                          <Button variant="secondary" disabled={busy} aria-label={`Archive ${item.fileName}`} onClick={() => { setReason(''); setArchiveTarget(item) }}>Archive</Button>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={archiveTarget != null}
        title="Archive attachment?"
        message={
          <>
            <p>{archiveTarget?.fileName} will be hidden from the list by default (it shows under Show archived), and only admins and the owning team can download it. It can be restored later.</p>
            <div className="mt-3">
              <label htmlFor={reasonId} className="block text-sm text-foreground">Reason (optional)</label>
              <Textarea id={reasonId} className="mt-1" maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </>
        }
        confirmLabel="Archive"
        danger
        pending={busy}
        onConfirm={() => void confirmArchive()}
        onCancel={() => { setArchiveTarget(null); setReason('') }}
      />
    </div>
  )
}
