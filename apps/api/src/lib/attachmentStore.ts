// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Content-addressed file storage for attachments, on the attachments volume.
 *
 * A file is stored once under its SHA-256: `<root>/<hh>/<sha256>` where `hh`
 * is the first two hex digits. Names come only from the digest, never from
 * the client, so there is nothing to traverse. Writes go to a temporary file
 * in the same directory, are flushed, then renamed into place, so a reader
 * never sees a partial file. Files are never deleted (attachments are only
 * archived); a write whose database insert then fails leaves an unreferenced
 * file that a later upload of the same content reuses.
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isSha256Hex } from '../domain/attachments'

/** Mount point of the attachments volume (ATTACHMENTS_DIR overrides it, e.g. in tests). */
export function attachmentsRoot(): string {
  return resolve(process.env.ATTACHMENTS_DIR || '/data/attachments')
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Path of a stored file, relative to the root (what file_path holds). */
export function relativeBlobPath(sha256: string): string {
  if (!isSha256Hex(sha256)) throw new Error('Invalid attachment digest.')
  return `${sha256.slice(0, 2)}/${sha256}`
}

/** Absolute path of a stored file. Only ever built from a validated digest. */
export function blobPath(sha256: string, root = attachmentsRoot()): string {
  return join(root, relativeBlobPath(sha256))
}

/** True when the file at `path` is a regular file whose content has this digest. */
async function fileHasDigest(path: string, sha256: string, size: number): Promise<boolean> {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile() || info.size !== size) return false
  return sha256Hex(new Uint8Array(await readFile(path))) === sha256
}

/**
 * Store bytes under their digest. A file already there with the same content
 * is kept; a damaged one is replaced. The file and its directory entry are
 * synced before returning, so a committed row never points at a lost file.
 * Returns the relative path.
 */
export async function storeBlob(bytes: Uint8Array, sha256: string, root = attachmentsRoot()): Promise<string> {
  const target = blobPath(sha256, root)
  if (await fileHasDigest(target, sha256, bytes.byteLength)) return relativeBlobPath(sha256)

  const dir = join(root, sha256.slice(0, 2))
  await mkdir(dir, { recursive: true, mode: 0o750 })
  const temp = join(dir, `.${sha256}.${randomUUID()}.tmp`)
  try {
    // 'wx': never follow or reuse an existing path.
    const handle = await open(temp, 'wx', 0o640)
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, target)
    const dirHandle = await open(dir, 'r')
    try {
      await dirHandle.sync()
    } finally {
      await dirHandle.close()
    }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
  return relativeBlobPath(sha256)
}

/** Size of a stored file, or null when it is missing (or not a regular file). */
export async function storedSize(sha256: string, root = attachmentsRoot()): Promise<number | null> {
  const info = await stat(blobPath(sha256, root)).catch(() => null)
  return info?.isFile() ? info.size : null
}
