// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Attachment rules that need no database or file system: the size cap, the
 * type allowlist checked against the file's own bytes, display-name cleaning,
 * and the download Content-Disposition header. Unit-tested in attachments.test.ts.
 */

/** Largest attachment accepted, in bytes (20 MiB). */
export const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024

/**
 * Largest upload request accepted (Content-Length): the file plus room for
 * the multipart framing. Anything larger is 413 before the body is read.
 */
export const ATTACHMENT_MAX_REQUEST_BYTES = ATTACHMENT_MAX_BYTES + 64 * 1024

/** Longest stored display name, in characters (the file_name column). */
export const FILE_NAME_MAX_LENGTH = 255

export type AttachmentKind = 'pdf' | 'docx' | 'xlsx' | 'png' | 'jpeg'

export const ATTACHMENT_TYPES: Record<AttachmentKind, { mimeType: string; extensions: readonly string[]; label: string }> = {
  pdf: { mimeType: 'application/pdf', extensions: ['pdf'], label: 'PDF' },
  docx: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['docx'], label: 'Word document' },
  xlsx: { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['xlsx'], label: 'Excel workbook' },
  png: { mimeType: 'image/png', extensions: ['png'], label: 'PNG image' },
  jpeg: { mimeType: 'image/jpeg', extensions: ['jpg', 'jpeg'], label: 'JPEG image' },
}

/** Every accepted file name extension, for messages and the UI's file picker. */
export const ALLOWED_EXTENSIONS = Object.values(ATTACHMENT_TYPES).flatMap((t) => t.extensions)

/** The kind for a stored MIME type (only allowlisted types map; anything else is null). */
export function kindForMimeType(mimeType: string | null | undefined): AttachmentKind | null {
  for (const [kind, type] of Object.entries(ATTACHMENT_TYPES)) {
    if (type.mimeType === mimeType) return kind as AttachmentKind
  }
  return null
}

const startsWith = (bytes: Uint8Array, prefix: readonly number[]) =>
  bytes.length >= prefix.length && prefix.every((b, i) => bytes[i] === b)

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_MAGIC = [0xff, 0xd8, 0xff]
const ZIP_LOCAL_MAGIC = [0x50, 0x4b, 0x03, 0x04] // PK\3\4

const ZIP_EOCD_SIG = 0x06054b50
const ZIP_CENTRAL_SIG = 0x02014b50
const ZIP_EOCD_MIN = 22
const ZIP_COMMENT_MAX = 0xffff
/** Office files have tens of entries; more than this is not a document we accept. */
const ZIP_MAX_ENTRIES = 5000

/**
 * Entry names from a ZIP's central directory, or null when it is not a
 * well-formed (non-ZIP64) archive. Bounds-checked throughout: a hostile file
 * can make this return null, never read past the buffer.
 */
export function zipEntryNames(bytes: Uint8Array): string[] | null {
  if (bytes.length < ZIP_EOCD_MIN || !startsWith(bytes, ZIP_LOCAL_MAGIC)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const lowest = Math.max(0, bytes.length - ZIP_EOCD_MIN - ZIP_COMMENT_MAX)
  let eocd = -1
  for (let i = bytes.length - ZIP_EOCD_MIN; i >= lowest; i--) {
    if (view.getUint32(i, true) === ZIP_EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null
  const entries = view.getUint16(eocd + 10, true)
  const cdSize = view.getUint32(eocd + 12, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  // 0xFFFF / 0xFFFFFFFF mean ZIP64, which no 20 MiB Office file needs.
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return null
  if (entries === 0 || entries > ZIP_MAX_ENTRIES) return null
  if (cdOffset + cdSize > eocd) return null
  const decoder = new TextDecoder('utf-8', { fatal: false })
  const names: string[] = []
  let p = cdOffset
  for (let n = 0; n < entries; n++) {
    if (p + 46 > cdOffset + cdSize) return null
    if (view.getUint32(p, true) !== ZIP_CENTRAL_SIG) return null
    const nameLength = view.getUint16(p + 28, true)
    const extraLength = view.getUint16(p + 30, true)
    const commentLength = view.getUint16(p + 32, true)
    const next = p + 46 + nameLength + extraLength + commentLength
    if (next > cdOffset + cdSize) return null
    names.push(decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)))
    p = next
  }
  return names
}

export type SniffResult = { kind: AttachmentKind } | { problem: string }

const NOT_ALLOWED = `The file is not an allowed type (${Object.values(ATTACHMENT_TYPES).map((t) => t.label).join(', ')}); its content was checked, not its name.`

/**
 * What the bytes are, judged only by their content: PDF, PNG and JPEG by
 * their signatures; DOCX and XLSX by their ZIP central directory (an OOXML
 * package with word/document.xml or xl/workbook.xml). Macro-enabled packages
 * (any vbaProject.bin) are refused even when named .docx / .xlsx.
 */
export function sniffAttachment(bytes: Uint8Array): SniffResult {
  if (startsWith(bytes, PDF_MAGIC)) return { kind: 'pdf' }
  if (startsWith(bytes, PNG_MAGIC)) return { kind: 'png' }
  if (startsWith(bytes, JPEG_MAGIC)) return { kind: 'jpeg' }
  if (startsWith(bytes, ZIP_LOCAL_MAGIC)) {
    const names = zipEntryNames(bytes)
    if (!names) return { problem: 'The file looks like a ZIP archive but could not be read as a Word or Excel document.' }
    const set = new Set(names)
    if (names.some((n) => /(^|\/)vbaProject\.bin$/i.test(n))) {
      return { problem: 'Macro-enabled documents are not accepted. Save the file without macros (.docx or .xlsx) and try again.' }
    }
    if (!set.has('[Content_Types].xml')) return { problem: NOT_ALLOWED }
    const word = set.has('word/document.xml')
    const excel = set.has('xl/workbook.xml')
    if (word && !excel) return { kind: 'docx' }
    if (excel && !word) return { kind: 'xlsx' }
    return { problem: NOT_ALLOWED }
  }
  return { problem: NOT_ALLOWED }
}

// Characters removed from display names: C0/C1 controls and DEL, bidi
// overrides and isolates, zero-width and BOM characters, line/paragraph
// separators. They can hide the real extension or break headers.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2028\u2029\u2060-\u2064\u2066-\u2069\ufeff]/g
// Characters Windows and common tools refuse in file names, plus the quote
// and backslash, which would need escaping in a quoted header value.
const RESERVED = /["*:<>?|\\/]/g

/** An unpaired UTF-16 surrogate (not well-formed Unicode; MariaDB cannot store it). */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

/** The extension of a file name, lower case, without the dot ('' if none). */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * A safe display name from the client's file name: the last path segment,
 * well-formed Unicode in NFC, no control or invisible characters, no
 * reserved characters, no leading dots, whitespace collapsed, at most 255
 * characters (the extension kept when shortening). '' when nothing is left.
 */
export function sanitizeFileName(raw: string): string {
  const lastSegment = raw.split(/[/\\]/).pop() ?? ''
  let name = lastSegment
    .replace(LONE_SURROGATE, '\ufffd')
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(RESERVED, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .trim()
  const chars = Array.from(name)
  if (chars.length > FILE_NAME_MAX_LENGTH) {
    const ext = fileExtension(name)
    const keep = ext && ext.length <= 10 ? `.${ext}` : ''
    name = chars.slice(0, FILE_NAME_MAX_LENGTH - Array.from(keep).length).join('').replace(/[. ]+$/, '') + keep
  }
  return name
}

export type FileNameCheck = { fileName: string } | { problem: string }

/**
 * The display name to store for a file whose content is `kind`: sanitised,
 * not empty, and ending in an extension that matches the content (so a PDF
 * cannot be stored as "invoice.html", nor a PNG as "report.pdf").
 */
export function checkFileName(raw: string, kind: AttachmentKind): FileNameCheck {
  const fileName = sanitizeFileName(raw)
  if (!fileName) return { problem: 'The file name is empty or contains only characters that are not allowed.' }
  const ext = fileExtension(fileName)
  const expected = ATTACHMENT_TYPES[kind].extensions
  if (!expected.includes(ext)) {
    const want = expected.map((e) => `.${e}`).join(' or ')
    return { problem: `The file's content is a ${ATTACHMENT_TYPES[kind].label}, so its name must end in ${want}.` }
  }
  return { fileName }
}

/** RFC 5987 percent-encoding (attr-char), for filename*. */
function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/**
 * Content-Disposition for a download: always `attachment` (never rendered
 * inline), an ASCII-only quoted `filename` fallback and the exact name as
 * UTF-8 in `filename*`. The name is sanitised again here, so even a legacy or
 * hand-edited row cannot inject quotes, separators or line breaks.
 */
export function contentDisposition(storedName: string): string {
  const name = sanitizeFileName(storedName) || 'attachment'
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/[";\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${rfc5987(name)}`
}

/** True for a lower-case hex SHA-256 digest (the only storage names used). */
export function isSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}
