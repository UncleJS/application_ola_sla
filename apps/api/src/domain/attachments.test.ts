// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { describe, expect, test } from 'bun:test'
import {
  ATTACHMENT_TYPES,
  checkFileName,
  contentDisposition,
  fileExtension,
  isSha256Hex,
  kindForMimeType,
  sanitizeFileName,
  sniffAttachment,
  zipEntryNames,
} from './attachments'
import { makeZip } from '../../tests/fixtures/zip'

const bytes = (...values: number[]) => new Uint8Array(values)
const text = (value: string) => new TextEncoder().encode(value)

describe('sniffAttachment', () => {
  test('recognises PDF, PNG and JPEG by their signatures', () => {
    expect(sniffAttachment(text('%PDF-1.7\n...'))).toEqual({ kind: 'pdf' })
    expect(sniffAttachment(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toEqual({ kind: 'png' })
    expect(sniffAttachment(bytes(0xff, 0xd8, 0xff, 0xe0, 0))).toEqual({ kind: 'jpeg' })
  })

  test('tells DOCX from XLSX by the package contents', () => {
    expect(sniffAttachment(makeZip(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']))).toEqual({ kind: 'docx' })
    expect(sniffAttachment(makeZip(['[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']))).toEqual({ kind: 'xlsx' })
  })

  test('refuses macro-enabled, ambiguous and non-Office ZIPs', () => {
    const macro = sniffAttachment(makeZip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin']))
    expect('problem' in macro && macro.problem).toContain('Macro')
    expect('problem' in sniffAttachment(makeZip(['[Content_Types].xml', 'word/document.xml', 'xl/workbook.xml']))).toBe(true)
    expect('problem' in sniffAttachment(makeZip(['word/document.xml']))).toBe(true)
    expect('problem' in sniffAttachment(makeZip(['evil.exe']))).toBe(true)
  })

  test('refuses everything else, whatever it claims to be', () => {
    for (const sample of [text('<html><script>alert(1)</script>'), text(' %PDF-1.7'), text('GIF89a'), bytes(0x4d, 0x5a), new Uint8Array(0), bytes(0x50, 0x4b)]) {
      expect('problem' in sniffAttachment(sample)).toBe(true)
    }
  })
})

describe('zipEntryNames', () => {
  test('reads the central directory', () => {
    expect(zipEntryNames(makeZip(['a.txt', 'b/c.xml']))).toEqual(['a.txt', 'b/c.xml'])
  })

  test('returns null for truncated or lying archives instead of reading past the end', () => {
    const zip = makeZip(['[Content_Types].xml', 'word/document.xml'])
    expect(zipEntryNames(zip.subarray(0, zip.length - 5))).toBeNull()
    const lying = zip.slice()
    // Claim a central directory far larger than the file.
    const eocd = lying.length - 22
    lying[eocd + 12] = 0xff
    lying[eocd + 13] = 0xff
    expect(zipEntryNames(lying)).toBeNull()
    const manyEntries = zip.slice()
    manyEntries[eocd + 10] = 0x10
    expect(zipEntryNames(manyEntries)).toBeNull()
    expect(zipEntryNames(text('PK\u0003\u0004 not really a zip'))).toBeNull()
  })
})

describe('sanitizeFileName', () => {
  test('keeps only the last path segment', () => {
    expect(sanitizeFileName('../../etc/passwd.pdf')).toBe('passwd.pdf')
    expect(sanitizeFileName('C:\\Users\\me\\contract.pdf')).toBe('contract.pdf')
  })

  test('removes control, bidi and invisible characters and replaces reserved ones', () => {
    expect(sanitizeFileName('a\r\nb\u0000c.pdf')).toBe('abc.pdf')
    expect(sanitizeFileName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe')
    expect(sanitizeFileName('zero\u200Bwidth.pdf')).toBe('zerowidth.pdf')
    expect(sanitizeFileName('a"b<c>d|e?f*g:h.pdf')).toBe('a_b_c_d_e_f_g_h.pdf')
  })

  test('drops leading dots and trailing dots or spaces, collapses whitespace', () => {
    expect(sanitizeFileName('...hidden.pdf')).toBe('hidden.pdf')
    expect(sanitizeFileName('  my   file.pdf. . ')).toBe('my file.pdf')
    expect(sanitizeFileName('...')).toBe('')
  })

  test('normalises to NFC and repairs lone surrogates', () => {
    expect(sanitizeFileName('Cafe\u0301.pdf')).toBe('Café.pdf')
    expect(sanitizeFileName('bad\uD800.pdf')).toBe('bad\uFFFD.pdf')
  })

  test('shortens long names to 255 characters, keeping the extension', () => {
    const long = `${'x'.repeat(400)}.pdf`
    const out = sanitizeFileName(long)
    expect(Array.from(out)).toHaveLength(255)
    expect(out.endsWith('.pdf')).toBe(true)
    const emoji = `${'😀'.repeat(300)}.pdf`
    expect(Array.from(sanitizeFileName(emoji))).toHaveLength(255)
  })
})

describe('checkFileName', () => {
  test('accepts names whose extension matches the content', () => {
    expect(checkFileName('Signed SLA.PDF', 'pdf')).toEqual({ fileName: 'Signed SLA.PDF' })
    expect(checkFileName('photo.jpeg', 'jpeg')).toEqual({ fileName: 'photo.jpeg' })
    expect(checkFileName('photo.jpg', 'jpeg')).toEqual({ fileName: 'photo.jpg' })
  })

  test('refuses a mismatched, missing or empty name', () => {
    expect('problem' in checkFileName('invoice.html', 'pdf')).toBe(true)
    expect('problem' in checkFileName('report.pdf', 'png')).toBe(true)
    expect('problem' in checkFileName('noextension', 'pdf')).toBe(true)
    expect('problem' in checkFileName('', 'pdf')).toBe(true)
    expect('problem' in checkFileName('\u0000\u202E', 'pdf')).toBe(true)
  })
})

describe('contentDisposition', () => {
  test('is always an attachment with an ASCII fallback and the UTF-8 name', () => {
    expect(contentDisposition('Signed SLA.pdf')).toBe(`attachment; filename="Signed SLA.pdf"; filename*=UTF-8''Signed%20SLA.pdf`)
    expect(contentDisposition('Café (v2).pdf')).toBe(`attachment; filename="Caf_ (v2).pdf"; filename*=UTF-8''Caf%C3%A9%20%28v2%29.pdf`)
  })

  test('cannot be broken by quotes, separators or line breaks in a stored name', () => {
    const header = contentDisposition('a";\r\nSet-Cookie: x=1;.pdf')
    expect(header).not.toMatch(/[\r\n]/)
    expect(header.match(/"/g)).toHaveLength(2)
    expect(header).toBe(`attachment; filename="a__Set-Cookie_ x=1_.pdf"; filename*=UTF-8''a_%3BSet-Cookie_%20x%3D1%3B.pdf`)
    expect(contentDisposition('')).toContain('filename="attachment"')
  })
})

describe('helpers', () => {
  test('fileExtension', () => {
    expect(fileExtension('a.PDF')).toBe('pdf')
    expect(fileExtension('.pdf')).toBe('')
    expect(fileExtension('a.')).toBe('')
    expect(fileExtension('a.tar.gz')).toBe('gz')
  })

  test('kindForMimeType maps only allowlisted types', () => {
    expect(kindForMimeType(ATTACHMENT_TYPES.pdf.mimeType)).toBe('pdf')
    expect(kindForMimeType('text/html')).toBeNull()
    expect(kindForMimeType(null)).toBeNull()
  })

  test('isSha256Hex', () => {
    expect(isSha256Hex('a'.repeat(64))).toBe(true)
    expect(isSha256Hex('A'.repeat(64))).toBe(false)
    expect(isSha256Hex('../' + 'a'.repeat(61))).toBe(false)
    expect(isSha256Hex(null)).toBe(false)
  })
})
