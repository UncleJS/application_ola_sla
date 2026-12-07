// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blobPath, relativeBlobPath, sha256Hex, storeBlob, storedSize } from './attachmentStore'

const root = await mkdtemp(join(tmpdir(), 'attachments-test-'))
afterAll(() => rm(root, { recursive: true, force: true }))

describe('attachment store', () => {
  test('stores content under its digest and reuses an existing file', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.7 hello')
    const sha = sha256Hex(bytes)
    expect(sha).toMatch(/^[0-9a-f]{64}$/)
    const rel = await storeBlob(bytes, sha, root)
    expect(rel).toBe(`${sha.slice(0, 2)}/${sha}`)
    expect(new Uint8Array(await readFile(blobPath(sha, root)))).toEqual(bytes)
    expect(await storedSize(sha, root)).toBe(bytes.byteLength)
    // A second store of the same content is a no-op and leaves no temp files.
    expect(await storeBlob(bytes, sha, root)).toBe(rel)
    expect(await readdir(join(root, sha.slice(0, 2)))).toEqual([sha])
  })

  test('replaces a damaged file of the same size', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.7 damaged?')
    const sha = sha256Hex(bytes)
    await storeBlob(bytes, sha, root)
    await writeFile(blobPath(sha, root), new TextEncoder().encode('%PDF-1.7 DAMAGED!'))
    await storeBlob(bytes, sha, root)
    expect(new Uint8Array(await readFile(blobPath(sha, root)))).toEqual(bytes)
  })

  test('reports a missing file as null', async () => {
    expect(await storedSize('0'.repeat(64), root)).toBeNull()
  })

  test('never builds a path from anything but a hex digest', () => {
    expect(() => relativeBlobPath('../../etc/passwd')).toThrow()
    expect(() => blobPath('A'.repeat(64), root)).toThrow()
    expect(() => blobPath('', root)).toThrow()
  })
})
