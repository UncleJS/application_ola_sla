// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Adversarial tests for version attachments (upload, list, download,
 * archive, restore), asserted against apps/api/openapi.yaml. Failing tests
 * are findings.
 *
 * NOT part of `bun run test` (that only runs `src/`), and every test is
 * skipped unless ADV_API_URL is set. Needs a THROWAWAY stack (see
 * tests/adversarial/auth for how to start one; the API container also needs
 * a writable ATTACHMENTS_DIR, /data/attachments in the image): it creates
 * teams, users and agreements, uploads files and archives an agreement.
 *
 * Run (inside the API container):
 *   ADV_API_URL=http://127.0.0.1:10201 ADV_ADMIN_EMAIL=admin@advtest.local \
 *   ADV_ADMIN_PASSWORD=... bun test tests/adversarial/attachments
 */

import { beforeAll, describe, expect, test } from 'bun:test'
import { makeZip } from '../../fixtures/zip'

const BASE = process.env.ADV_API_URL?.replace(/\/$/, '')
const ADMIN_EMAIL = process.env.ADV_ADMIN_EMAIL ?? ''
const ADMIN_PASSWORD = process.env.ADV_ADMIN_PASSWORD ?? ''

const suite = BASE ? describe : describe.skip

type Res = { status: number; body: any; text: string; headers: Headers }

async function wrap(res: Response): Promise<Res> {
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, body, text, headers: res.headers }
}

async function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<Res> {
  const headers: Record<string, string> = {}
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  let payload: string | undefined
  if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body)
    headers['content-type'] = 'application/json'
  }
  return wrap(await fetch(`${BASE}${path}`, { method, headers, body: payload }))
}

const get = (path: string, token?: string) => call('GET', path, { token })
const post = (path: string, body: unknown, token?: string) => call('POST', path, { body, token })

/** Multipart upload of one or more parts (default: one `file` part). */
async function upload(versionId: number, parts: { field?: string; bytes: Uint8Array; name: string; type?: string }[], token?: string) {
  const form = new FormData()
  for (const p of parts) form.append(p.field ?? 'file', new File([p.bytes], p.name, { type: p.type ?? 'application/octet-stream' }))
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  return wrap(await fetch(`${BASE}/agreement-versions/${versionId}/attachments`, { method: 'POST', headers, body: form }))
}
/**
 * Upload with a hand-written multipart body, so the filename parameter is sent
 * exactly as given (FormData would re-encode it).
 */
async function rawUpload(versionId: number, filenameParam: string, bytes: Uint8Array, token?: string) {
  const boundary = `----adv${RUN}`
  const head = enc(`--${boundary}\r\nContent-Disposition: form-data; name="file"; ${filenameParam}\r\nContent-Type: application/pdf\r\n\r\n`)
  const tail = enc(`\r\n--${boundary}--\r\n`)
  const body = new Uint8Array([...head, ...bytes, ...tail])
  const headers: Record<string, string> = { 'content-type': `multipart/form-data; boundary=${boundary}` }
  if (token) headers.authorization = `Bearer ${token}`
  return wrap(await fetch(`${BASE}/agreement-versions/${versionId}/attachments`, { method: 'POST', headers, body }))
}
const uploadOne = (versionId: number, bytes: Uint8Array, name: string, token?: string) => upload(versionId, [{ bytes, name }], token)

function expectStatus(res: Res, ...allowed: number[]) {
  if (!allowed.includes(res.status)) {
    throw new Error(`expected status ${allowed.join('|')}, got ${res.status}: ${res.text.slice(0, 400)}`)
  }
}

const RUN = Date.now().toString(36)
const PW = `Adv${RUN}Passw0rd`
const today = () => new Date().toISOString().slice(0, 10)
const mail = (name: string) => `${name}-att-${RUN}@advtest.local`
const enc = (s: string) => new TextEncoder().encode(s)
let uniq = 0
/** A distinct minimal PDF each call (attachments dedupe by content). */
const pdf = () => enc(`%PDF-1.4\n% ${RUN}-${++uniq}\n%%EOF\n`)
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...enc(`${RUN}-${++uniq}`)])

const ctx = { admin: '', t1: 0, t2: 0, owner: '', outsider: '', seq: 0 }

async function login(email: string, password: string) {
  const res = await post('/auth/login', { emailAddress: email, password })
  expectStatus(res, 200)
  return res.body as { token: string; user: { userAccountId: number } }
}

async function createTeam(name: string) {
  const res = await post('/master/teams', { teamName: `${name}-${RUN}` }, ctx.admin)
  expectStatus(res, 201)
  return Number(res.body.internalTeamId)
}

async function createUser(key: string, internalTeamId: number | null) {
  const res = await post('/master/users', { fullName: `Adv ${key}`, emailAddress: mail(key), password: PW, internalTeamId }, ctx.admin)
  expectStatus(res, 201)
  return (await login(mail(key), PW)).token
}

/** A DRAFT agreement owned by team 1; returns its id and its version id. */
async function agreement() {
  ctx.seq += 1
  const created = await post('/agreements', {
    agreementTypeCode: 'OLA',
    agreementCode: `ADVA-${RUN}-${ctx.seq}`,
    agreementTitle: `Adversarial attachments ${ctx.seq}`,
    owningTeamId: ctx.t1,
    versionTitle: 'v1',
    effectiveFrom: today(),
    raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }],
  }, ctx.owner)
  expectStatus(created, 201)
  return { agreementId: Number(created.body.agreement.agreementId), versionId: Number(created.body.versions[0].agreementVersionId) }
}

suite('adversarial attachments', () => {
  beforeAll(async () => {
    ctx.admin = (await login(ADMIN_EMAIL, ADMIN_PASSWORD)).token
    ctx.t1 = await createTeam('adv-att-t1')
    ctx.t2 = await createTeam('adv-att-t2')
    ctx.owner = await createUser('owner', ctx.t1)
    ctx.outsider = await createUser('outsider', ctx.t2)
  }, 120_000)

  test('anonymous requests are 401', async () => {
    const { versionId } = await agreement()
    expectStatus(await get(`/agreement-versions/${versionId}/attachments`), 401)
    expectStatus(await uploadOne(versionId, pdf(), 'a.pdf'), 401)
    expectStatus(await get('/attachments/1/download'), 401)
    expectStatus(await call('POST', '/attachments/1/archive'), 401)
  })

  test('owner uploads, lists and downloads the exact bytes with safe headers', async () => {
    const { versionId } = await agreement()
    const bytes = pdf()
    const res = await uploadOne(versionId, bytes, 'Signed SLA.pdf', ctx.owner)
    expectStatus(res, 201)
    expect(res.body.canUpload).toBe(true)
    const id = Number(res.body.agreementAttachmentId)
    const item = res.body.items.find((i: any) => i.agreementAttachmentId === id)
    expect(item.fileName).toBe('Signed SLA.pdf')
    expect(item.mimeType).toBe('application/pdf')
    expect(item.sizeBytes).toBe(bytes.length)
    expect(item.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(item.uploadedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)

    const dl = await fetch(`${BASE}/attachments/${id}/download`, { headers: { authorization: `Bearer ${ctx.outsider}` } })
    expect(dl.status).toBe(200)
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(bytes)
    expect(dl.headers.get('content-type')).toBe('application/pdf')
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff')
    expect(dl.headers.get('content-security-policy')).toContain('sandbox')
    expect(dl.headers.get('content-disposition')).toStartWith('attachment;')
    expect(dl.headers.get('cache-control')).toContain('no-store')
  })

  test('outsiders can list but not upload, archive or restore', async () => {
    const { versionId } = await agreement()
    const up = await uploadOne(versionId, pdf(), 'x.pdf', ctx.owner)
    expectStatus(up, 201)
    const id = up.body.agreementAttachmentId
    const list = await get(`/agreement-versions/${versionId}/attachments`, ctx.outsider)
    expectStatus(list, 200)
    expect(list.body.canUpload).toBe(false)
    expectStatus(await uploadOne(versionId, pdf(), 'y.pdf', ctx.outsider), 403)
    expectStatus(await post(`/attachments/${id}/archive`, { reason: 'x' }, ctx.outsider), 403)
    expectStatus(await post(`/attachments/${id}/archive`, { reason: 'x' }, ctx.owner), 200)
    expectStatus(await post(`/attachments/${id}/restore`, {}, ctx.outsider), 403)
  })

  test('an archived attachment is hidden by default and downloadable only by the owning team', async () => {
    const { versionId } = await agreement()
    const up = await uploadOne(versionId, pdf(), 'old.pdf', ctx.owner)
    const id = up.body.agreementAttachmentId
    const archived = await post(`/attachments/${id}/archive`, { reason: 'superseded' }, ctx.owner)
    expectStatus(archived, 200)
    expect(archived.body.items.find((i: any) => i.agreementAttachmentId === id).archivedReason).toBe('superseded')
    expect((await get(`/agreement-versions/${versionId}/attachments`, ctx.owner)).body.items).toHaveLength(0)
    expect((await get(`/agreement-versions/${versionId}/attachments?includeArchived=true`, ctx.owner)).body.items).toHaveLength(1)
    expectStatus(await get(`/attachments/${id}/download`, ctx.outsider), 403)
    expectStatus(await get(`/attachments/${id}/download`, ctx.owner), 200)
    expectStatus(await post(`/attachments/${id}/archive`, {}, ctx.owner), 409)
    expectStatus(await post(`/attachments/${id}/restore`, {}, ctx.owner), 200)
    expectStatus(await post(`/attachments/${id}/restore`, {}, ctx.owner), 409)
  })

  test('content type is judged by bytes, and the name must match it', async () => {
    const { versionId } = await agreement()
    const html = enc('<html><script>alert(1)</script></html>')
    expectStatus(await upload(versionId, [{ bytes: html, name: 'invoice.pdf', type: 'application/pdf' }], ctx.owner), 422)
    expectStatus(await uploadOne(versionId, enc('MZ\u0090\u0000 fake exe'), 'setup.pdf', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, enc('GIF89a....'), 'a.png', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, pdf(), 'report.html', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, png(), 'report.pdf', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, pdf(), 'noextension', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, png(), 'chart.png', ctx.owner), 201)
  })

  test('macro-enabled, ambiguous and foreign ZIPs are refused; clean OOXML is accepted', async () => {
    const { versionId } = await agreement()
    const macro = makeZip(['[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin'])
    expectStatus(await uploadOne(versionId, macro, 'm.docx', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, makeZip(['[Content_Types].xml', 'xl/workbook.xml', 'xl/vbaProject.bin']), 'm.xlsx', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, makeZip(['[Content_Types].xml', 'word/document.xml', 'xl/workbook.xml']), 'both.docx', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, makeZip(['payload.exe']), 'a.docx', ctx.owner), 422)
    const broken = makeZip(['[Content_Types].xml', 'word/document.xml']).slice(0, 40)
    expectStatus(await uploadOne(versionId, broken, 'broken.docx', ctx.owner), 422)
    expectStatus(await uploadOne(versionId, makeZip(['[Content_Types].xml', 'word/document.xml', `r${RUN}`]), 'ok.docx', ctx.owner), 201)
    expectStatus(await uploadOne(versionId, makeZip(['[Content_Types].xml', 'xl/workbook.xml', `r${RUN}`]), 'ok.xlsx', ctx.owner), 201)
    expectStatus(await uploadOne(versionId, makeZip(['[Content_Types].xml', 'word/document.xml', `s${RUN}`]), 'ok.xlsx', ctx.owner), 422)
  })

  test('hostile file names are cleaned and cannot inject headers', async () => {
    const { versionId } = await agreement()
    // As a browser sends it: quote and line break percent-encoded, the rest raw.
    const res = await rawUpload(versionId, 'filename="../../etc/a%22;%0D%0ASet-Cookie: x=1;\u202Efdp.pdf"', pdf(), ctx.owner)
    expectStatus(res, 201)
    const item = res.body.items[0]
    expect(item.fileName).not.toMatch(/[\r\n"/\\\u202E]/)
    expect(item.fileName.endsWith('.pdf')).toBe(true)
    const dl = await fetch(`${BASE}/attachments/${item.agreementAttachmentId}/download`, { headers: { authorization: `Bearer ${ctx.owner}` } })
    expect(dl.status).toBe(200)
    expect(dl.headers.get('set-cookie')).toBeNull()
    const cd = dl.headers.get('content-disposition') ?? ''
    expect(cd.match(/"/g)).toHaveLength(2)
    expect(cd).not.toMatch(/[\r\n]/)
    // A raw quote ends the parameter early: the name has no extension, so 422.
    expectStatus(await rawUpload(versionId, 'filename="a".pdf"', pdf(), ctx.owner), 422)
    // Path segments, backslashes and invisible-only names.
    const win = await rawUpload(versionId, 'filename="C:\\Users\\me\\contract.pdf"', pdf(), ctx.owner)
    expectStatus(win, 201)
    expect(win.body.items.some((i: any) => i.fileName === 'contract.pdf')).toBe(true)
    expectStatus(await uploadOne(versionId, pdf(), '\u202E\u200B.pdf', ctx.owner), 422)
    const long = await uploadOne(versionId, pdf(), `${'x'.repeat(600)}.pdf`, ctx.owner)
    expectStatus(long, 201)
    expect(long.body.items.some((i: any) => i.fileName.length === 255 && i.fileName.endsWith('.pdf'))).toBe(true)
  })

  test('empty, oversized and malformed bodies are refused', async () => {
    const { versionId } = await agreement()
    expectStatus(await uploadOne(versionId, new Uint8Array(0), 'empty.pdf', ctx.owner), 422)
    const big = new Uint8Array(20 * 1024 * 1024 + 1)
    big.set(enc('%PDF-1.4\n'))
    expectStatus(await uploadOne(versionId, big, 'big.pdf', ctx.owner), 413)
    const huge = new Uint8Array(21 * 1024 * 1024)
    expectStatus(await uploadOne(versionId, huge, 'huge.pdf', ctx.owner), 413)
    // JSON, wrong field name, two files.
    expectStatus(await post(`/agreement-versions/${versionId}/attachments`, { file: 'x' }, ctx.owner), 415)
    expectStatus(await upload(versionId, [{ field: 'document', bytes: pdf(), name: 'a.pdf' }], ctx.owner), 422)
    expectStatus(await upload(versionId, [{ bytes: pdf(), name: 'a.pdf' }, { bytes: pdf(), name: 'b.pdf' }], ctx.owner), 422)
    // Multipart content type with a garbage body.
    const garbage = await fetch(`${BASE}/agreement-versions/${versionId}/attachments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ctx.owner}`, 'content-type': 'multipart/form-data; boundary=zzz' },
      body: 'not multipart at all',
    })
    expect([400, 422]).toContain(garbage.status)
    // Nothing was stored.
    expect((await get(`/agreement-versions/${versionId}/attachments?includeArchived=true`, ctx.owner)).body.items).toHaveLength(0)
  }, 60_000)

  test('duplicate content is 409, also when two uploads race', async () => {
    const { versionId } = await agreement()
    const bytes = pdf()
    expectStatus(await uploadOne(versionId, bytes, 'a.pdf', ctx.owner), 201)
    expectStatus(await uploadOne(versionId, bytes, 'b.pdf', ctx.owner), 409)
    const race = pdf()
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => uploadOne(versionId, race, `r${i}.pdf`, ctx.owner)))
    const codes = results.map((r) => r.status).sort()
    expect(codes.filter((c) => c === 201)).toHaveLength(1)
    expect(codes.filter((c) => c === 409)).toHaveLength(5)
    // Restoring an archived copy while another active copy exists is 409.
    const list = await get(`/agreement-versions/${versionId}/attachments`, ctx.owner)
    const first = list.body.items.find((i: any) => i.fileName === 'a.pdf').agreementAttachmentId
    expectStatus(await post(`/attachments/${first}/archive`, {}, ctx.owner), 200)
    expectStatus(await uploadOne(versionId, bytes, 'again.pdf', ctx.owner), 201)
    expectStatus(await post(`/attachments/${first}/restore`, {}, ctx.owner), 409)
  }, 60_000)

  test('an archived agreement refuses uploads, archive and restore (409)', async () => {
    const { agreementId, versionId } = await agreement()
    const up = await uploadOne(versionId, pdf(), 'keep.pdf', ctx.owner)
    const id = up.body.agreementAttachmentId
    expectStatus(await post(`/agreements/${agreementId}/archive`, { reason: 'adv' }, ctx.admin), 200)
    expectStatus(await uploadOne(versionId, pdf(), 'late.pdf', ctx.owner), 409)
    expectStatus(await post(`/attachments/${id}/archive`, {}, ctx.owner), 409)
    expectStatus(await get(`/agreement-versions/${versionId}/attachments`, ctx.owner), 200)
    expectStatus(await get(`/attachments/${id}/download`, ctx.owner), 200)
  })

  test('ids are validated; unknown ids are 404', async () => {
    for (const bad of ['0', '-1', 'abc', '1.5', '99999999999999999999', '1%20OR%201=1']) {
      const res = await get(`/attachments/${bad}/download`, ctx.owner)
      expect([400, 404, 422]).toContain(res.status)
    }
    expectStatus(await get('/attachments/2147483000/download', ctx.owner), 404)
    expectStatus(await get('/agreement-versions/2147483000/attachments', ctx.owner), 404)
    expectStatus(await uploadOne(2147483000, pdf(), 'a.pdf', ctx.owner), 404)
    expectStatus(await post('/attachments/2147483000/archive', {}, ctx.owner), 404)
  })

  test('archive reason is bounded and typed', async () => {
    const { versionId } = await agreement()
    const id = (await uploadOne(versionId, pdf(), 'r.pdf', ctx.owner)).body.agreementAttachmentId
    expectStatus(await post(`/attachments/${id}/archive`, { reason: 'x'.repeat(256) }, ctx.owner), 422)
    expectStatus(await post(`/attachments/${id}/archive`, { reason: 42 }, ctx.owner), 422)
    expectStatus(await post(`/attachments/${id}/archive`, { reason: 'x'.repeat(255) }, ctx.owner), 200)
  })
})
