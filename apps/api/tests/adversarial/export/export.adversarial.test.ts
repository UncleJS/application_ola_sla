// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Adversarial tests for the agreement version export
 * (GET /agreement-versions/{id}/export?format=md|html), asserted against
 * apps/api/openapi.yaml. Failing tests are findings.
 *
 * NOT part of `bun run test` (that only runs `src/`), and every test is
 * skipped unless ADV_API_URL is set. Needs a THROWAWAY stack (see
 * tests/adversarial/auth for how to start one): it creates teams, users and
 * agreements.
 *
 * Run (inside the API container):
 *   ADV_API_URL=http://127.0.0.1:10201 ADV_ADMIN_EMAIL=admin@advtest.local \
 *   ADV_ADMIN_PASSWORD=... bun test tests/adversarial/export
 */

import { beforeAll, describe, expect, test } from 'bun:test'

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

function expectStatus(res: Res, ...allowed: number[]) {
  if (!allowed.includes(res.status)) {
    throw new Error(`expected status ${allowed.join('|')}, got ${res.status}: ${res.text.slice(0, 400)}`)
  }
}

const RUN = Date.now().toString(36)
const PW = `Adv${RUN}Passw0rd`
const today = () => new Date().toISOString().slice(0, 10)
const mail = (name: string) => `${name}-exp-${RUN}@advtest.local`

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

const XSS = [
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(2)>',
  '<a href="javascript:alert(3)">x</a>',
  '<svg onload=alert(4)>',
  '[x](javascript:alert(5))',
].join(' ')

type Body = 'MARKDOWN' | 'HTML' | 'TEXT'

/** An agreement with hostile text in every user-controlled field; DRAFT, owned by team 1. */
async function agreement(opts: { code?: string; format?: Body; body?: string; hostile?: boolean } = {}) {
  ctx.seq += 1
  const hostile = opts.hostile ?? true
  const created = await post(
    '/agreements',
    {
      agreementTypeCode: 'OLA',
      agreementCode: opts.code ?? `ADVE-${RUN}-${ctx.seq}`,
      agreementTitle: hostile ? `T${ctx.seq} ${XSS}` : `Adversarial export ${ctx.seq}`,
      owningTeamId: ctx.t1,
      versionTitle: hostile ? `V ${XSS}` : 'v1',
      summaryOfChanges: hostile ? XSS : null,
      documentBody: opts.body ?? null,
      documentFormatCode: opts.format ?? 'MARKDOWN',
      effectiveFrom: today(),
      partyLinks: [{ partyType: 'TEAM', internalTeamId: ctx.t2, roleLabel: hostile ? `Role ${XSS}`.slice(0, 100) : 'Role', notes: hostile ? XSS : null }],
      raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1, notes: hostile ? XSS : null }],
    },
    ctx.owner,
  )
  expectStatus(created, 201)
  const versionId = Number(created.body.versions[0].agreementVersionId)
  if (hostile) {
    const measure = await post(
      `/agreement-versions/${versionId}/measures`,
      { measureName: `M ${XSS}`.slice(0, 255), measureDescription: XSS, formula: XSS, measurementSource: XSS, reportingPeriod: '<b>x</b>' },
      ctx.owner,
    )
    expectStatus(measure, 201)
  }
  return { agreementId: Number(created.body.agreement.agreementId), versionId }
}

const exportOf = (versionId: number | string, format: string, token = ctx.outsider) => get(`/agreement-versions/${versionId}/export?format=${format}`, token)

/** True when `text` has `needle` anywhere except as escaped text (checked by the callers' own regexes). */
const lower = (s: string) => s.toLowerCase()

suite('adversarial agreement version export', () => {
  beforeAll(async () => {
    ctx.admin = (await login(ADMIN_EMAIL, ADMIN_PASSWORD)).token
    ctx.t1 = await createTeam('adv-exp-t1')
    ctx.t2 = await createTeam('adv-exp-t2')
    ctx.owner = await createUser('owner', ctx.t1)
    ctx.outsider = await createUser('outsider', ctx.t2)
  }, 120_000)

  test('anonymous and bad-token requests are 401', async () => {
    const { versionId } = await agreement({ hostile: false })
    expectStatus(await get(`/agreement-versions/${versionId}/export?format=md`), 401)
    expectStatus(await get(`/agreement-versions/${versionId}/export?format=html`), 401)
    expectStatus(await get(`/agreement-versions/${versionId}/export?format=md`, 'not-a-token'), 401)
    expectStatus(await get(`/agreement-versions/${versionId}/export`), 401)
  })

  test('missing or invalid format is 422', async () => {
    const { versionId } = await agreement({ hostile: false })
    const base = `/agreement-versions/${versionId}/export`
    expectStatus(await get(base, ctx.owner), 422)
    expectStatus(await get(`${base}?format=`, ctx.owner), 422)
    for (const bad of ['pdf', 'MD', 'HTML', 'Md', 'md%20', 'txt', 'json', 'md,html', '..', '%00', 'md%00', 'html%0d%0a']) {
      expectStatus(await get(`${base}?format=${bad}`, ctx.owner), 422)
    }
    expectStatus(await get(`${base}?format=md&format=html`, ctx.owner), 422, 200)
    expectStatus(await get(`${base}?format[]=md`, ctx.owner), 422)
    expectStatus(await get(`${base}?format[0]=md`, ctx.owner), 422)
    expectStatus(await get(`${base}?format=%5B%22md%22%5D`, ctx.owner), 422)
  })

  test('unknown and garbage version ids are 404 or 422, never 500', async () => {
    for (const id of ['999999999', '0', '2147483647']) {
      expectStatus(await exportOf(id, 'md', ctx.owner), 404, 422)
    }
    for (const id of ['abc', '-1', '1.5', '1e3', '%20', '0x10', 'NaN', '99999999999999999999', '1%27%20OR%201=1', '%00']) {
      expectStatus(await exportOf(id, 'md', ctx.owner), 404, 422)
    }
    // An agreement id is not a version id: with an unknown id the answer is still 404.
    expectStatus(await exportOf('999999998', 'html', ctx.owner), 404)
  })

  test('md export: headers, body shape, footer and timestamp format', async () => {
    const { versionId } = await agreement({ hostile: false, body: '# Doc\n\nHello' })
    const res = await exportOf(versionId, 'md')
    expectStatus(res, 200)
    expect(res.headers.get('content-type')).toStartWith('text/markdown')
    const cd = res.headers.get('content-disposition') ?? ''
    expect(cd).toStartWith('attachment;')
    expect(cd).toMatch(/filename="ADVE-[A-Za-z0-9._-]+-v1\.md"/)
    expect(cd).not.toMatch(/[\r\n]/)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.text).toContain('## Details')
    expect(res.text).toContain('## Approval record')
    expect(res.text).toContain('© 2026 UncleJS — Licensed under [AGPL-3.0-or-later](https://www.gnu.org/licenses/agpl-3.0.txt)')
    expect(res.text).toMatch(/Exported \d{4}.?-\d{2}.?-\d{2} \d{2}:\d{2}:\d{2} UTC/)
    expect(res.text).not.toMatch(/\b(AM|PM)\b/)
    expect(res.text).not.toMatch(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/)
  })

  test('html export: headers, CSP meta, footer and sandboxing CSP header', async () => {
    const { versionId } = await agreement({ hostile: false, body: '# Doc\n\nHello' })
    const res = await exportOf(versionId, 'html')
    expectStatus(res, 200)
    expect(res.headers.get('content-type')).toStartWith('text/html')
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;.*filename="ADVE-[A-Za-z0-9._-]+-v1\.html"/)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('sandbox')
    expect(csp).toContain("default-src 'none'")
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.text).toStartWith('<!DOCTYPE html>')
    expect(res.text).toContain('http-equiv="Content-Security-Policy"')
    expect(res.text).toContain('<h3>Doc</h3>')
    expect(res.text).toContain('Licensed under <a href="https://www.gnu.org/licenses/agpl-3.0.txt"')
    expect(res.text).toMatch(/Exported \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/)
    expect(res.text).not.toMatch(/\b(AM|PM)\b/)
  })

  test('a hostile agreement code cannot inject headers or path parts into the file name', async () => {
    const hostileCode = `ADVX-${RUN}-${++ctx.seq}"; x=1/../<b>‮`
    const created = await post(
      '/agreements',
      {
        agreementTypeCode: 'OLA',
        agreementCode: hostileCode,
        agreementTitle: 'hostile code',
        owningTeamId: ctx.t1,
        versionTitle: 'v1',
        effectiveFrom: today(),
        raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }],
      },
      ctx.owner,
    )
    // The API may refuse such a code; then there is nothing to export.
    expectStatus(created, 201, 422)
    if (created.status !== 201) return
    const versionId = Number(created.body.versions[0].agreementVersionId)
    for (const format of ['md', 'html']) {
      const res = await exportOf(versionId, format)
      expectStatus(res, 200)
      const cd = res.headers.get('content-disposition') ?? ''
      expect(cd).toStartWith('attachment;')
      expect(cd).not.toMatch(/[\r\n‮]/)
      expect(cd).not.toContain('..')
      expect(cd).not.toMatch(/filename="[^"]*[\\/<>][^"]*"/)
      expect(cd).toContain(`-v1.${format}`)
      expect(res.headers.get('set-cookie')).toBeNull()
      // The escaped title heading must still be one line.
      if (format === 'md') expect(res.text.split('\n')[0]).toStartWith('#')
      if (format === 'html') expect(res.text).not.toContain('<b>')
    }
  })

  test('html export has no script, handler or javascript: URL outside escaped text, for each body format', async () => {
    const bodies: Record<Body, string> = {
      MARKDOWN: `# ${XSS}\n\n${XSS}\n\n- ${XSS}\n\n> ${XSS}\n\n| a | b |\n| - | - |\n| ${XSS} | x |\n\n\`\`\`\n${XSS}\n\`\`\`\n\n<script>alert(6)</script>\n\n<img src=x onerror=alert(7)>`,
      HTML: `<p onclick=alert(1)>${XSS}</p><script>alert(2)</script><a href="javascript:alert(3)" onmouseover=alert(4)>x</a><img src=x onerror=alert(5)><svg><script>alert(6)</script></svg><scr<script>ipt>alert(7)</script><noscript><p title="</noscript><img src=x onerror=alert(8)>"></noscript></main></body></html><!-- <script>alert(9)</script> -->`,
      TEXT: `${XSS}\n</pre><script>alert(10)</script>\n</main><img src=x onerror=alert(11)>`,
    }
    for (const format of ['MARKDOWN', 'HTML', 'TEXT'] as Body[]) {
      const { versionId } = await agreement({ format, body: bodies[format] })
      const res = await exportOf(versionId, 'html')
      expectStatus(res, 200)
      const html = res.text
      // Strip the document's own head (it legitimately has CSP and style) before looking for markup.
      const page = html.slice(html.indexOf('<body>'))
      expect(lower(page)).not.toContain('<script')
      expect(lower(page)).not.toContain('<img')
      expect(lower(page)).not.toContain('<svg')
      expect(lower(page)).not.toContain('<iframe')
      expect(page).not.toMatch(/<[^>]*\son\w+\s*=/i)
      expect(page).not.toMatch(/href\s*=\s*["']?\s*javascript:/i)
      expect(page).not.toMatch(/<[^>]*javascript:/i)
      // Only the page's own single <style> lives in the head, none in the body.
      expect(lower(page)).not.toContain('<style')
      // The user text is still there, as escaped text.
      expect(page).toContain('&lt;script&gt;')
      // The page's own structure survived: exactly one main, body and footer.
      expect(page.match(/<\/main>/g)!.length).toBe(1)
      expect(page.match(/<\/body>/g)!.length).toBe(1)
      expect(page.match(/<footer>/g)!.length).toBe(1)
    }
  })

  test('html export escapes hostile title, version, party, RACI and measure text', async () => {
    const { versionId } = await agreement({ format: 'TEXT', body: 'plain' })
    const res = await exportOf(versionId, 'html')
    expectStatus(res, 200)
    const html = res.text
    expect(lower(html)).not.toContain('<script')
    expect(lower(html)).not.toContain('<img')
    expect(lower(html)).not.toContain('<svg')
    expect(html).not.toMatch(/<[^>]*\son\w+\s*=/i)
    expect(html).not.toMatch(/<[^>]*javascript:/i)
    // <title> carries the escaped agreement title.
    const title = /<title>([\s\S]*?)<\/title>/.exec(html)
    expect(title).not.toBeNull()
    expect(title![1]).not.toContain('<')
    expect(title![1]).toContain('&lt;script&gt;')
    // Every hostile field is present as escaped text.
    expect((html.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/g) ?? []).length).toBeGreaterThanOrEqual(6)
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(2)&gt;')
  })

  test('md export escapes hostile text in every field and cannot be broken out of by bodies', async () => {
    for (const format of ['MARKDOWN', 'HTML', 'TEXT'] as Body[]) {
      const body = `intro\n\`\`\`\n${XSS}\n\`\`\`\n<script>alert(1)</script>`
      const { versionId } = await agreement({ format, body })
      const res = await exportOf(versionId, 'md')
      expectStatus(res, 200)
      const md = res.text
      const head = md.slice(0, md.indexOf('## Document'))
      const tail = md.slice(md.indexOf('## Approval record'))
      // Outside the document body, markup characters are escaped.
      for (const part of [head, tail]) {
        expect(part).not.toMatch(/(?<!\\)<(script|img|svg|a )/i)
        expect(part).not.toMatch(/(?<!\\)\]\(javascript:/i)
        expect(part).not.toMatch(/(?<!\\)\[x\]\(/)
      }
      expect(head).toContain('\\<script\\>')
      expect(head).toContain('\\<img src=x onerror=alert')
      if (format !== 'MARKDOWN') {
        // TEXT and HTML bodies sit in a fence longer than the ``` inside them.
        const doc = md.slice(md.indexOf('## Document'), md.indexOf('## Approval record'))
        const open = /\n(`{4,})(html|text)\n/.exec(doc)
        expect(open).not.toBeNull()
        expect(doc.split(open![1]!).length - 1).toBe(2)
      }
    }
  })

  test('a user outside the owning team can export (read access), and so can the owner and admin', async () => {
    const { versionId } = await agreement({ hostile: false })
    for (const token of [ctx.outsider, ctx.owner, ctx.admin]) {
      expectStatus(await exportOf(versionId, 'md', token), 200)
      expectStatus(await exportOf(versionId, 'html', token), 200)
    }
  })

  test('a DRAFT version carries the not-approved note; an archived agreement says so', async () => {
    const { agreementId, versionId } = await agreement({ hostile: false })
    for (const format of ['md', 'html']) {
      const res = await exportOf(versionId, format)
      expectStatus(res, 200)
      expect(res.text).toContain('This version is draft and has not been approved.')
      expect(res.text).not.toContain('This agreement is archived.')
    }
    const archived = await post(`/agreements/${agreementId}/archive`, { reason: 'adversarial export test' }, ctx.admin)
    if (archived.status === 200) {
      const res = await exportOf(versionId, 'md')
      expectStatus(res, 200)
      expect(res.text).toContain('This agreement is archived.')
    } else {
      // Archiving is not the subject here; do not fail the suite on a different route's behaviour.
      expectStatus(archived, 404, 409, 422)
    }
  })

  test('repeated and concurrent exports are stable and never 5xx', async () => {
    const { versionId } = await agreement({ format: 'MARKDOWN', body: `${'`'.repeat(50_000)}\n${'['.repeat(50_000)}\n${'>'.repeat(20_000)}\n${'#'.repeat(20_000)}` })
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => exportOf(versionId, i % 2 ? 'md' : 'html')))
    for (const res of results) expectStatus(res, 200)
  })
})
