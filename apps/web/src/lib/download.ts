// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * The file name from a Content-Disposition header: `filename*` (RFC 5987,
 * UTF-8) first, then the quoted `filename`; path parts and control
 * characters are dropped. `fallback` when there is none.
 */
export function fileNameFromDisposition(header: string | null | undefined, fallback: string): string {
  if (!header) return fallback
  let name: string | null = null
  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)
  if (extended) {
    try {
      name = decodeURIComponent(extended[1]!.trim())
    } catch {
      name = null
    }
  }
  if (!name) {
    const quoted = /filename\s*=\s*"([^"]*)"/i.exec(header) ?? /filename\s*=\s*([^;\s]+)/i.exec(header)
    name = quoted ? quoted[1]! : null
  }
  // eslint-disable-next-line no-control-regex
  const cleaned = (name ?? '').split(/[/\\]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback
}

/** Saves a blob through a temporary link (the URL is revoked shortly after). */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Some browsers start the download asynchronously; revoke afterwards.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
