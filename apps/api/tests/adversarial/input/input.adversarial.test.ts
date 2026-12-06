// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Adversarial input tests (categories A boundaries/hostile values,
 * B combinations, C property-based, F resource abuse / dependency failure).
 *
 * Black-box: every test talks HTTP to a running API. The whole file is
 * skipped unless ADV_API_URL is set, so the normal `bun run test` stays green.
 *
 * NEVER point this at a stack whose data you care about: it creates thousands
 * of rows. Run it against a throwaway pod.
 *
 * Environment:
 *   ADV_API_URL         e.g. http://127.0.0.1:10201 (required, else skipped)
 *   ADV_ADMIN_EMAIL     admin login of the throwaway stack
 *   ADV_ADMIN_PASSWORD  admin password of the throwaway stack
 *   ADV_SEED_ROWS       agreements to seed for the latency tests (default 3000, 0 = skip)
 *   ADV_DB_STATE        unset: normal run. `down`: the DB container is stopped or
 *                       paused; only the "F dependency failure" group runs.
 *                       `stalling`: the DB is up at the start; the runner pauses
 *                       it about 1 s after this file prints ADV-STALL-READY and
 *                       unpauses it when the file ends (writes in flight, F12).
 *   ADV_TOKEN           admin JWT, required when ADV_DB_STATE=down: log in while
 *                       the DB is still up, then stop or pause it. Login needs the
 *                       DB, so without a token the outage tests see 401, not 503.
 *   ADV_WEB_ORIGIN      the web origin the API allows for CORS
 *                       (default http://127.0.0.1:10200)
 *   ADV_FC_SEED         seed for the property tests (default 20261206)
 *
 * Property tests use fast-check when it can be imported, otherwise a seeded
 * PRNG fallback runs the same properties. fast-check is NOT a repo dependency;
 * install it only inside a throwaway container copy, e.g.
 *   podman exec <ctr> bash -c 'cd /opt/bootstrap/workspace && bun add --no-save fast-check'
 *
 * Run (inside a container in the same pod as the API):
 *   ADV_API_URL=http://127.0.0.1:10201 ADV_ADMIN_EMAIL=... ADV_ADMIN_PASSWORD=... \
 *     bun test apps/api/tests/adversarial/input --timeout 120000
 */

import { beforeAll, describe, expect, test } from 'bun:test'

const API = process.env.ADV_API_URL ?? ''
const ADMIN_EMAIL = process.env.ADV_ADMIN_EMAIL ?? ''
const ADMIN_PASSWORD = process.env.ADV_ADMIN_PASSWORD ?? ''
const DB_STATE = process.env.ADV_DB_STATE ?? ''
const SEED_ROWS = Number(process.env.ADV_SEED_ROWS ?? 3000)
const FC_SEED = Number(process.env.ADV_FC_SEED ?? 20261206)
/** The web app's origin, which the API allows for CORS. */
const WEB_ORIGIN = process.env.ADV_WEB_ORIGIN ?? 'http://127.0.0.1:10200'

const normalRun = Boolean(API) && DB_STATE === ''
const outageRun = Boolean(API) && DB_STATE === 'down'
const stallRun = Boolean(API) && DB_STATE === 'stalling'
const describeStall = stallRun ? describe : describe.skip
const describeNormal = normalRun ? describe : describe.skip
const describeOutage = outageRun ? describe : describe.skip

// ── HTTP helpers ─────────────────────────────────────────────────────────────

type Res = { status: number; text: string; json: any; ms: number; headers: Headers }

let TOKEN = ''
const RUN = Date.now().toString(36)
let seq = 0
const uniq = (prefix: string) => `${prefix}-${RUN}-${++seq}`

async function call(
  method: string,
  path: string,
  body?: unknown,
  opts: { token?: string | null; contentType?: string | null; raw?: string | Uint8Array; timeoutMs?: number; headers?: Record<string, string> } = {},
): Promise<Res> {
  const headers: Record<string, string> = { ...opts.headers }
  const token = opts.token === undefined ? TOKEN : opts.token
  if (token) headers.authorization = `Bearer ${token}`
  let payload: string | Uint8Array | undefined
  if (opts.raw !== undefined) payload = opts.raw
  else if (body !== undefined) payload = JSON.stringify(body)
  const ct = opts.contentType === undefined ? (payload !== undefined ? 'application/json' : null) : opts.contentType
  if (ct) headers['content-type'] = ct
  const started = performance.now()
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: payload,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
  })
  const text = await res.text()
  const ms = performance.now() - started
  let json: any = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: res.status, text, json, ms, headers: res.headers }
}

const get = (p: string, o?: Parameters<typeof call>[3]) => call('GET', p, undefined, o)
const post = (p: string, b?: unknown, o?: Parameters<typeof call>[3]) => call('POST', p, b, o)
const put = (p: string, b?: unknown, o?: Parameters<typeof call>[3]) => call('PUT', p, b, o)

/** Text that must never appear in a response body (SQL, driver, stack traces). */
const LEAK = /\b(ER_[A-Z_]+|sqlMessage|sqlState|errno|SQL syntax|mysql2?|mariadb|drizzle|INSERT INTO|SELECT .* FROM|UPDATE .* SET|Duplicate entry|foreign key constraint|at [\w.<>]+ \(|node_modules|\.ts:\d+)/i

function describeRes(r: Res) {
  return `${r.status} ${r.text.slice(0, 300)}`
}

/** No 5xx, no leak, and a JSON error envelope on every non-2xx. */
function expectClean(r: Res, ctx = '') {
  const where = `${ctx} -> ${describeRes(r)}`
  expect(r.status, where).toBeLessThan(500)
  expect(LEAK.test(r.text), `leak: ${where}`).toBe(false)
  if (r.status >= 400) {
    expect(typeof r.json?.message, `error envelope: ${where}`).toBe('string')
    expect(r.json?.error, `error mirrors message: ${where}`).toBe(r.json?.message)
  }
}

function expectStatus(r: Res, status: number | number[], ctx = '') {
  const allowed = Array.isArray(status) ? status : [status]
  expect(allowed, `${ctx} -> ${describeRes(r)}`).toContain(r.status)
  if (r.status !== 500) expectClean(r, ctx)
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** Canonical form of a decimal string, so "1.5000" == "1.5" and "-0" == "0". */
function canonDecimal(v: string | number | null): string | null {
  if (v === null || v === undefined) return null
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(v).trim())
  if (!m) return `INVALID(${v})`
  const int = m[2].replace(/^0+(?=\d)/, '')
  const frac = (m[3] ?? '').replace(/0+$/, '')
  const body = frac ? `${int}.${frac}` : int
  return body === '0' ? '0' : `${m[1] === '-' ? '-' : ''}${body}`
}

function isRealDate(s: string) {
  if (!DATE_ONLY.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  if (y < 1 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

// ── Seeded PRNG fallback + optional fast-check ───────────────────────────────

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let fc: any = null
try {
  fc = await import('fast-check')
  fc = fc.default ?? fc
} catch {
  fc = null
}

/** Hostile scalar values used by the fuzzers. */
const HOSTILE: unknown[] = [
  null, true, false, 0, -1, -0, 1.5, 2147483647, 2147483648, 2 ** 53 + 1, 1e308, -1e308, 1e-7,
  '', ' ', '\t\n', '0', '-1', '1.5', 'NaN', 'Infinity', '-Infinity', '1e999', '0x10', '2147483648',
  "' OR 1=1 -- ", "'; DROP TABLE agreement; --", '" OR ""="', '\\', '%', '_', '\u0000', '\r\n',
  '<script>alert(1)</script>', '../../etc/passwd', '😀'.repeat(300), 'é'.repeat(70000), 'a'.repeat(70000),
  '\ud800', '‮evil', 'é', '9999-12-31', '2026-02-30', '0000-00-00',
  [], [1], ['x'], {}, { a: 1 }, [null], { __proto__: { admin: true } },
]

function randomHostile(rand: () => number): unknown {
  return HOSTILE[Math.floor(rand() * HOSTILE.length)]
}

/** Random unicode string (code points across all planes, no lone surrogates). */
function randomUnicode(rand: () => number, maxLen: number): string {
  const len = Math.floor(rand() * (maxLen + 1))
  let s = ''
  for (let i = 0; i < len; i++) {
    const bucket = rand()
    let cp: number
    if (bucket < 0.3) cp = 0x20 + Math.floor(rand() * 0x5f)
    else if (bucket < 0.4) cp = Math.floor(rand() * 0x20) // control chars incl. NUL, CR, LF
    else if (bucket < 0.7) cp = 0x80 + Math.floor(rand() * (0xd7ff - 0x80))
    else if (bucket < 0.8) cp = 0xe000 + Math.floor(rand() * (0xffff - 0xe000))
    else cp = 0x10000 + Math.floor(rand() * (0x10ffff - 0x10000))
    s += String.fromCodePoint(cp)
  }
  return s
}

/**
 * Run `check` on `runs` generated inputs. fast-check drives generation (and
 * shrinking) when available; otherwise the seeded PRNG generator is used.
 */
async function forAll<T>(
  runs: number,
  fcArb: ((fc: any) => any) | null,
  fallback: (rand: () => number, i: number) => T,
  check: (value: T) => Promise<void>,
) {
  if (fc && fcArb) {
    await fc.assert(fc.asyncProperty(fcArb(fc), check), { numRuns: runs, seed: FC_SEED, endOnFailure: true })
    return
  }
  const rand = mulberry32(FC_SEED)
  for (let i = 0; i < runs; i++) await check(fallback(rand, i))
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const fx = {
  adminId: 0,
  teamId: 0,
  team2Id: 0,
  clientId: 0,
  supplierId: 0,
  serviceId: 0,
  measureCategoryId: 0,
  unitId: 0,
  frequencyId: 0,
  agreementId: 0,
  versionId: 0,
  measureId: 0,
}

async function login(email: string, password: string) {
  return post('/auth/login', { emailAddress: email, password }, { token: null })
}

async function createAgreement(extra: Record<string, unknown> = {}) {
  const r = await post('/agreements', {
    agreementTypeCode: 'SLA',
    agreementCode: uniq('ADV'),
    agreementTitle: 'Adversarial agreement',
    versionTitle: 'v1',
    raciAssignments: [{ roleCode: 'A', internalTeamId: fx.teamId }],
    ...extra,
  })
  return r
}

async function newVersion(): Promise<{ agreementId: number; versionId: number }> {
  const r = await createAgreement()
  expect(r.status, describeRes(r)).toBe(201)
  return { agreementId: r.json.agreement.agreementId, versionId: r.json.versions[0].agreementVersionId }
}

async function versionDetail(agreementId: number, versionId: number) {
  const r = await get(`/agreements/${agreementId}`)
  expect(r.status, describeRes(r)).toBe(200)
  return r.json.versions.find((v: any) => v.agreementVersionId === versionId)
}

async function measureById(versionId: number, measureId: number, includeArchived = true) {
  const r = await get(`/agreement-versions/${versionId}/measures${includeArchived ? '?includeArchived=true' : ''}`)
  expect(r.status, describeRes(r)).toBe(200)
  return r.json.items.find((m: any) => m.agreementMeasureId === measureId)
}

async function createMeasure(versionId: number, body: Record<string, unknown>) {
  return post(`/agreement-versions/${versionId}/measures`, { measureName: uniq('m'), ...body })
}

async function teamById(id: number) {
  const r = await get('/bootstrap')
  expect(r.status).toBe(200)
  return r.json.masterData.internalTeams.find((t: any) => t.internalTeamId === id)
}

if (normalRun || stallRun) {
  beforeAll(async () => {
    const r = await login(ADMIN_EMAIL, ADMIN_PASSWORD)
    if (r.status !== 200) throw new Error(`admin login failed: ${describeRes(r)}`)
    TOKEN = r.json.token
    fx.adminId = r.json.user.userAccountId
    const mk = async (path: string, body: unknown, key: string) => {
      const res = await post(path, body)
      if (res.status !== 201) throw new Error(`fixture ${path}: ${describeRes(res)}`)
      return res.json[key] as number
    }
    fx.teamId = await mk('/master/teams', { teamName: uniq('team') }, 'internalTeamId')
    fx.team2Id = await mk('/master/teams', { teamName: uniq('team') }, 'internalTeamId')
    fx.clientId = await mk('/master/clients', { clientName: uniq('client') }, 'clientId')
    fx.supplierId = await mk('/master/suppliers', { supplierName: uniq('supplier') }, 'supplierId')
    fx.serviceId = await mk('/master/services', { serviceName: uniq('service') }, 'serviceId')
    fx.measureCategoryId = await mk('/master/measure-categories', { categoryCode: uniq('mc'), categoryName: 'cat' }, 'measureCategoryId')
    fx.unitId = await mk('/master/measurement-units', { unitCode: uniq('u').slice(0, 50), unitName: 'unit' }, 'measurementUnitId')
    fx.frequencyId = await mk('/master/measurement-frequencies', { frequencyCode: uniq('f').slice(0, 50), frequencyName: 'freq' }, 'measurementFrequencyId')
    const v = await newVersion()
    fx.agreementId = v.agreementId
    fx.versionId = v.versionId
    const m = await createMeasure(fx.versionId, {})
    if (m.status !== 201) throw new Error(`fixture measure: ${describeRes(m)}`)
    fx.measureId = m.json.agreementMeasureId
  }, 60_000)
}

// ═════════════════════════════════════════════════════════════════════════════
// A. Boundaries and hostile values
// ═════════════════════════════════════════════════════════════════════════════

describeNormal('A. boundaries and hostile values', () => {
  // ── login ──────────────────────────────────────────────────────────────────
  describe('A1 login body', () => {
    test('missing / null / wrong-typed / oversize credentials are 422, never 500', async () => {
      const bodies: unknown[] = [
        {},
        { emailAddress: ADMIN_EMAIL },
        { password: 'x' },
        { emailAddress: null, password: null },
        { emailAddress: 1, password: 2 },
        { emailAddress: [ADMIN_EMAIL], password: ['x'] },
        { emailAddress: '', password: '' },
        { emailAddress: 'a'.repeat(256), password: 'x' },
        { emailAddress: ADMIN_EMAIL, password: 'x'.repeat(1025) },
      ]
      for (const b of bodies) expectStatus(await post('/auth/login', b, { token: null }), 422, JSON.stringify(b).slice(0, 80))
    })

    test('SQL injection in emailAddress is a plain 401 (no bypass, no SQL error)', async () => {
      for (const email of ["' OR '1'='1", `${ADMIN_EMAIL}' -- `, '" OR 1=1 #']) {
        expectStatus(await login(email, ADMIN_PASSWORD), 401, email)
      }
    })

    test('accent-folded variant of the admin e-mail must not log in as the admin', async () => {
      // utf8mb4_uca1400_ai_ci makes "ádmin" = "admin"; the backoff key does not fold accents.
      const [local, domain] = ADMIN_EMAIL.split('@')
      const folded = `${local.replace(/a/, 'á').replace(/e/, 'é')}@${domain}`
      expect(folded).not.toBe(ADMIN_EMAIL)
      const r = await login(folded, ADMIN_PASSWORD)
      expectStatus(r, 401, `login as ${folded}`)
    })
  })

  // ── VARCHAR limits ─────────────────────────────────────────────────────────
  describe('A2 VARCHAR max and max+1 on every master resource', () => {
    const cases: Array<{ path: string; field: string; max: number; base: () => Record<string, unknown> }> = [
      { path: '/master/teams', field: 'teamName', max: 255, base: () => ({}) },
      { path: '/master/clients', field: 'clientName', max: 255, base: () => ({}) },
      { path: '/master/clients', field: 'clientType', max: 100, base: () => ({ clientName: uniq('c') }) },
      { path: '/master/suppliers', field: 'supplierName', max: 255, base: () => ({}) },
      { path: '/master/suppliers', field: 'supplierType', max: 100, base: () => ({ supplierName: uniq('s') }) },
      { path: '/master/services', field: 'serviceName', max: 255, base: () => ({}) },
      { path: '/master/service-categories', field: 'categoryName', max: 255, base: () => ({}) },
      { path: '/master/client-areas', field: 'areaName', max: 255, base: () => ({ clientId: fx.clientId }) },
      { path: '/master/client-areas', field: 'areaType', max: 100, base: () => ({ clientId: fx.clientId, areaName: 'x' }) },
      { path: '/master/business-units', field: 'buName', max: 200, base: () => ({ clientId: fx.clientId }) },
      { path: '/master/measure-categories', field: 'categoryCode', max: 100, base: () => ({ categoryName: 'x' }) },
      { path: '/master/measure-categories', field: 'categoryName', max: 255, base: () => ({ categoryCode: uniq('mc') }) },
      { path: '/master/measurement-units', field: 'unitCode', max: 50, base: () => ({ unitName: 'x' }) },
      { path: '/master/measurement-units', field: 'unitSymbol', max: 20, base: () => ({ unitCode: uniq('u').slice(0, 40), unitName: 'x' }) },
      { path: '/master/measurement-frequencies', field: 'frequencyCode', max: 50, base: () => ({ frequencyName: 'x' }) },
    ]
    for (const c of cases) {
      test(`${c.path} ${c.field}: exactly ${c.max} ASCII is 201, ${c.max + 1} is 422`, async () => {
        const tag = `${RUN}${++seq}`
        const exact = (tag + 'x'.repeat(c.max)).slice(0, c.max)
        expectStatus(await post(c.path, { ...c.base(), [c.field]: exact }), 201, `${c.field} len ${c.max}`)
        const over = (tag + 'y'.repeat(c.max + 1)).slice(0, c.max + 1)
        expectStatus(await post(c.path, { ...c.base(), [c.field]: over }), 422, `${c.field} len ${c.max + 1}`)
      })
    }

    test('measureName of exactly 255 four-byte emoji fits VARCHAR(255) utf8mb4 and the spec maxLength (code points)', async () => {
      const name = '😀'.repeat(255)
      const r = await createMeasure(fx.versionId, { measureName: name })
      expectStatus(r, 201, '255 emoji measureName')
      const m = await measureById(fx.versionId, r.json.agreementMeasureId)
      expect(m.measureName).toBe(name)
    })

    test('256 four-byte emoji is 422 (not truncated, not 500)', async () => {
      expectStatus(await createMeasure(fx.versionId, { measureName: '😀'.repeat(256) }), 422)
    })

    test('agreementCode 100 is 201, 101 is 422; versionTitle 256 is 422', async () => {
      const code = (uniq('AC') + 'z'.repeat(100)).slice(0, 100)
      expectStatus(await createAgreement({ agreementCode: code }), 201)
      expectStatus(await createAgreement({ agreementCode: code + 'q' }), 422)
      expectStatus(await createAgreement({ versionTitle: 't'.repeat(256) }), 422)
    })
  })

  // ── TEXT limits (65535 BYTES in MariaDB) ───────────────────────────────────
  describe('A3 TEXT columns hold 65535 bytes, the schema counts characters', () => {
    const twoByte = 'é'.repeat(65535) // 131070 bytes in utf8mb4
    const fourByte = '😀'.repeat(20000) // 80000 bytes, 40000 UTF-16 units

    test('team description: 65535 ASCII chars round-trips (201)', async () => {
      const r = await post('/master/teams', { teamName: uniq('t'), description: 'd'.repeat(65535) })
      expectStatus(r, 201)
      expect((await teamById(r.json.internalTeamId)).description.length).toBe(65535)
    })

    const textFields: Array<[string, () => Promise<Res>]> = [
      ['team description (2-byte)', () => post('/master/teams', { teamName: uniq('t'), description: twoByte })],
      ['team description (4-byte)', () => post('/master/teams', { teamName: uniq('t'), description: fourByte })],
      ['service description', () => post('/master/services', { serviceName: uniq('s'), serviceDescription: twoByte })],
      ['business unit description', () => post('/master/business-units', { clientId: fx.clientId, buName: uniq('b'), description: twoByte })],
      ['measure description', () => createMeasure(fx.versionId, { measureDescription: twoByte })],
      ['measure measurementSource', () => createMeasure(fx.versionId, { measurementSource: twoByte })],
      ['agreement summaryOfChanges', () => createAgreement({ summaryOfChanges: twoByte })],
      ['RACI notes', () => createAgreement({ raciAssignments: [{ roleCode: 'A', internalTeamId: fx.teamId, notes: twoByte }] })],
      ['party notes', () => createAgreement({ partyLinks: [{ partyType: 'TEAM', roleLabel: 'x', internalTeamId: fx.teamId, notes: twoByte }] })],
      ['version PUT summaryOfChanges', () => put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', summaryOfChanges: twoByte })],
    ]
    for (const [name, send] of textFields) {
      test(`${name}: over 65535 bytes but within the char limit is a clean 4xx (or stored losslessly), never 500`, async () => {
        const r = await send()
        expectClean(r, name)
      })
    }
  })

  // ── unicode, control chars, round trips ────────────────────────────────────
  describe('A4 hostile strings round-trip byte-for-byte', () => {
    const samples: Record<string, string> = {
      emoji4byte: '𝕏😀🏳️‍🌈👩🏽‍💻𠜎',
      combining: 'é ä Z̵̡̢',
      rtl: '‮evil‬ مرحبا שלום',
      nul: 'a\u0000b',
      crlf: 'line1\r\nline2\rline3\n',
      zeroWidth: 'a​b﻿c',
      sqlQuote: "O'Brien\"; DROP TABLE agreement; -- \\' %_",
      xss: '<img src=x onerror=alert(1)><script>alert(document.cookie)</script>',
      trailingSpace: 'pad   ',
    }
    for (const [label, s] of Object.entries(samples)) {
      test(`${label}: measure name/description/formula stored verbatim`, async () => {
        const name = `${uniq('rt')} ${s}`
        const r = await createMeasure(fx.versionId, { measureName: name, measureDescription: s, formula: s, reportingPeriod: s.slice(0, 50) })
        expectStatus(r, 201, label)
        const m = await measureById(fx.versionId, r.json.agreementMeasureId)
        expect(m.measureName).toBe(name)
        expect(m.measureDescription).toBe(s)
        expect(m.formula).toBe(s)
        expect(m.reportingPeriod).toBe(s.slice(0, 50))
      })
    }

    test('documentBody of 1,000,000 four-byte chars? no: 500,000 emoji (1,000,000 UTF-16 units) round-trips', async () => {
      const body = '😀'.repeat(500_000)
      const r = await createAgreement({ documentBody: body })
      expectStatus(r, 201)
      expect(r.json.versions[0].documentBody).toBe(body)
    }, 60_000)

    test('lone surrogate is rejected or preserved, not silently replaced with U+FFFD', async () => {
      const raw = `{"measureName":"${uniq('ls')}","measureDescription":"x\\ud800y"}`
      const r = await post(`/agreement-versions/${fx.versionId}/measures`, undefined, { raw })
      expectClean(r)
      if (r.status === 201) {
        const m = await measureById(fx.versionId, r.json.agreementMeasureId)
        expect(m.measureDescription, 'lone surrogate silently rewritten').toBe('x\ud800y')
      }
    })

    test('whitespace-only required names are rejected (422)', async () => {
      expectStatus(await post('/master/teams', { teamName: '   ' }), 422, 'teamName blank')
      expectStatus(await post('/master/clients', { clientName: '\t\n' }), 422, 'clientName blank')
      expectStatus(await createMeasure(fx.versionId, { measureName: ' ' }), 422, 'measureName blank')
      expectStatus(await createAgreement({ agreementTitle: '  ', versionTitle: ' ' }), 422, 'agreementTitle blank')
    })

    test('SQL injection payloads in every string field are stored verbatim and the schema is intact', async () => {
      const inj = "x'); DROP TABLE agreement_measure; SELECT ('"
      const r = await createAgreement({ agreementTitle: inj, versionTitle: inj, summaryOfChanges: inj, documentBody: inj })
      expectStatus(r, 201)
      expect(r.json.agreement.agreementTitle).toBe(inj)
      const list = await get('/agreements?limit=5')
      expectStatus(list, 200)
      expectStatus(await get(`/agreement-versions/${fx.versionId}/measures`), 200)
    })
  })

  // ── ids and path params ────────────────────────────────────────────────────
  describe('A5 path params', () => {
    // '%31' (URL-decodes to 1) and '01' (leading zero) are legitimate aliases of id 1 and are not listed.
    const bad = ['0', '-1', '2147483648', '99999999999', '1.5', '1e3', '0x1', '１', '..%2F..%2Fetc%2Fpasswd', '1%00', "1'", '1%20OR%201=1', 'NaN', 'Infinity', ' 1']
    for (const p of bad) {
      test(`GET /agreements/${p} is 404 (or 422), never 500 or a different record`, async () => {
        const r = await get(`/agreements/${p}`)
        expectStatus(r, [404, 422], p)
      })
    }
    test('PUT measure with traversal / overflow ids is 404', async () => {
      for (const [v, m] of [['..', '1'], ['1', '..%2F1'], ['2147483648', '1'], [String(fx.versionId), '2147483647']]) {
        expectStatus(await put(`/agreement-versions/${v}/measures/${m}`, { measureName: 'x' }), [404, 422], `${v}/${m}`)
      }
    })
  })

  describe('A6 integer ids and numbers in bodies', () => {
    const badIds: unknown[] = [0, -1, 2147483648, 2 ** 53 + 1, 1.5, 'NaN', 'Infinity', '-0.5', '1e999', true, [], {}, '']
    for (const v of badIds) {
      test(`ownerTeamId=${JSON.stringify(v)} is 422`, async () => {
        expectStatus(await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', ownerTeamId: v }), 422, JSON.stringify(v))
      })
    }
    test('-0 as an id is 422 (minimum 1)', async () => {
      const raw = `{"versionTitle":"v1","ownerTeamId":-0}`
      expectStatus(await put(`/agreement-versions/${fx.versionId}`, undefined, { raw }), 422)
    })
    test('unknown but in-range FK id is 422, not 500', async () => {
      expectStatus(await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', ownerTeamId: 2147483647 }), 422)
      expectStatus(await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', serviceIds: [2147483647] }), 422)
      expectStatus(await createMeasure(fx.versionId, { measurementUnitId: 2147483647 }), 422)
    })
    test('sortOrder bounds: ±1,000,000 ok, ±1,000,001 and 1.5 are 422', async () => {
      expectStatus(await createMeasure(fx.versionId, { sortOrder: 1_000_000 }), 201)
      expectStatus(await createMeasure(fx.versionId, { sortOrder: -1_000_000 }), 201)
      expectStatus(await createMeasure(fx.versionId, { sortOrder: 1_000_001 }), 422)
      expectStatus(await createMeasure(fx.versionId, { sortOrder: -1_000_001 }), 422)
      expectStatus(await createMeasure(fx.versionId, { sortOrder: 1.5 }), 422)
    })
  })

  describe('A7 DECIMAL(18,4) targetValue / thresholdValue', () => {
    const ok: Array<[unknown, string | null]> = [
      ['99999999999999.9999', '99999999999999.9999'],
      ['-99999999999999.9999', '-99999999999999.9999'],
      ['0', '0'],
      ['-0', '0'],
      ['-0.0000', '0'],
      ['+5', '5'],
      ['  7.25 ', '7.25'],
      ['000123.4000', '123.4'],
      [0.1, '0.1'],
      [-0, '0'],
      [99.5, '99.5'],
      ['', null],
      [null, null],
    ]
    for (const [input, expected] of ok) {
      test(`targetValue ${JSON.stringify(input)} stores ${expected}`, async () => {
        const raw = `{"measureName":"${uniq('dec')}","targetValue":${input === -0 ? '-0' : JSON.stringify(input)}}`
        const r = await post(`/agreement-versions/${fx.versionId}/measures`, undefined, { raw })
        expectStatus(r, 201, JSON.stringify(input))
        const m = await measureById(fx.versionId, r.json.agreementMeasureId)
        expect(canonDecimal(m.targetValue)).toBe(expected)
      })
    }
    const bad: unknown[] = ['100000000000000', '1.23456', 'NaN', 'Infinity', '-Infinity', '1e5', '0x10', '1,5', '.5', '5.', '--1', '1 2', 1e21, 1e-7, 0.1 + 0.2, true, [], {}, 'x'.repeat(41)]
    for (const input of bad) {
      test(`targetValue ${JSON.stringify(input)} is 422`, async () => {
        expectStatus(await createMeasure(fx.versionId, { targetValue: input }), 422, JSON.stringify(input))
      })
    }
    test('a JSON number that cannot be represented exactly is rejected or stored exactly (no silent precision loss)', async () => {
      // 18 significant digits: JSON.parse gives 12345678901234.568
      const raw = `{"measureName":"${uniq('prec')}","targetValue":12345678901234.5678}`
      const r = await post(`/agreement-versions/${fx.versionId}/measures`, undefined, { raw })
      expectClean(r)
      if (r.status === 201) {
        const m = await measureById(fx.versionId, r.json.agreementMeasureId)
        expect(canonDecimal(m.targetValue), 'client sent 12345678901234.5678').toBe('12345678901234.5678')
      }
    })
  })

  describe('A8 dates (yyyy-MM-dd)', () => {
    const cases: Array<[string, number]> = [
      ['2024-02-29', 200],
      ['2023-02-29', 422],
      ['2026-02-30', 422],
      ['2026-04-31', 422],
      ['2026-13-01', 422],
      ['2026-00-10', 422],
      ['0000-00-00', 422],
      ['1970-01-01', 200],
      ['9999-12-31', 200],
      ['1000-01-01', 200],
      ['2026-1-8', 422],
      ['2026-01-08T00:00:00Z', 422],
      ['2026-01-08 00:00:00', 422],
      ['20260108', 422],
      ['2026/01/08', 422],
      [' 2026-01-08', 422],
      ['２０２６-０１-０８', 422],
      ['+02026-01-08', 422],
      ['', 422],
    ]
    for (const [value, status] of cases) {
      test(`effectiveFrom/reviewDueDate "${value}" -> ${status}`, async () => {
        const r = await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', effectiveFrom: value, reviewDueDate: value })
        expectStatus(r, status, value)
        if (status === 200) {
          const v = r.json.versions.find((x: any) => x.agreementVersionId === fx.versionId)
          expect(v.effectiveFrom).toBe(value)
          expect(v.reviewDueDate).toBe(value)
        }
      })
    }
    test('null clears the date; omitted keeps it', async () => {
      await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', effectiveFrom: '2025-05-05' })
      let v = await versionDetail(fx.agreementId, fx.versionId)
      expect(v.effectiveFrom).toBe('2025-05-05')
      await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1' })
      v = await versionDetail(fx.agreementId, fx.versionId)
      expect(v.effectiveFrom).toBe('2025-05-05')
      await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', effectiveFrom: null })
      v = await versionDetail(fx.agreementId, fx.versionId)
      expect(v.effectiveFrom).toBeNull()
    })
  })

  describe('A9 pagination and query strings', () => {
    for (const ep of ['/agreements', '/audit']) {
      for (const q of ['limit=0', 'limit=-1', 'limit=1001', 'limit=99999999999999999999', 'limit=1.5', 'limit=abc', 'limit=', 'offset=-1', 'offset=1000001', 'offset=1e3', "limit=1;DROP TABLE agreement", 'limit=0x10']) {
        test(`${ep}?${q} is 422 (or default for empty), never 500`, async () => {
          const r = await get(`${ep}?${q}`)
          if (q === 'limit=') expectStatus(r, [200, 422], q)
          else if (ep === '/audit' && q === 'limit=1001') expectStatus(r, 422, q)
          else expectStatus(r, 422, q)
        })
      }
      test(`${ep}?offset=1000000 is 200 with no items`, async () => {
        const r = await get(`${ep}?offset=1000000`)
        expectStatus(r, 200)
        expect(r.json.items).toEqual([])
      })
    }
    test('next-code type: only SLA/OLA (any case) accepted; injection is 422', async () => {
      expectStatus(await get('/agreements/next-code?type=OLA'), 200)
      for (const t of ["SLA'--", 'SLA|OLA', '.*', 'SLA)', '', 'ı', 'X'.repeat(11)]) {
        expectStatus(await get(`/agreements/next-code?type=${encodeURIComponent(t)}`), 422, t)
      }
    })
    test('includeArchived accepts only the spec enum true/false', async () => {
      for (const v of ['true', 'false']) expectStatus(await get(`/agreement-versions/${fx.versionId}/measures?includeArchived=${v}`), 200, v)
      for (const v of ['TRUE', '1', 'yes', 'abcdef', "'"]) {
        expectStatus(await get(`/agreement-versions/${fx.versionId}/measures?includeArchived=${encodeURIComponent(v)}`), 422, v)
      }
    })
  })

  describe('A10 content types and malformed bodies', () => {
    test('malformed JSON is 400 with the error envelope', async () => {
      for (const raw of ['{"teamName":', '{teamName:"x"}', "{'teamName':'x'}", '{"teamName":"x",}', '\u0000', 'null', '[]', '"str"', '1']) {
        const r = await post('/master/teams', undefined, { raw })
        expectStatus(r, [400, 422], JSON.stringify(raw))
      }
    })
    test('a JSON body sent as text/plain is not processed as JSON (415/422)', async () => {
      const r = await post('/master/teams', undefined, { raw: JSON.stringify({ teamName: uniq('tp') }), contentType: 'text/plain' })
      expectStatus(r, [415, 422])
    })
    test('form-urlencoded body is refused: the API is JSON only (415/422)', async () => {
      const r = await post('/master/teams', undefined, { raw: `teamName=${uniq('form')}`, contentType: 'application/x-www-form-urlencoded' })
      expectStatus(r, [415, 422], 'form body')
    })
    test('multipart body is refused (415/422)', async () => {
      const fd = new FormData()
      fd.set('teamName', uniq('mp'))
      const res = await fetch(`${API}/master/teams`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: fd })
      expect([415, 422], `multipart -> ${res.status}`).toContain(res.status)
    })
    test('a non-JSON body on POST/PUT/PATCH is exactly 415 with the error envelope, even before auth', async () => {
      const t = await post('/master/teams', { teamName: uniq('ct') })
      expectStatus(t, 201, 'setup team')
      const cases: Array<[string, string, string | null]> = [
        ['POST', '/master/teams', 'text/plain'],
        ['POST', '/master/teams', 'application/x-www-form-urlencoded'],
        ['POST', '/master/teams', 'application/xml'],
        ['POST', '/master/teams', null],
        ['PUT', `/master/teams/${t.json.internalTeamId}`, 'text/plain; charset=utf-8'],
        ['POST', '/auth/login', 'text/plain'],
      ]
      for (const [method, path, contentType] of cases) {
        const r = await call(method, path, undefined, { raw: JSON.stringify({ teamName: uniq('ct'), emailAddress: 'x@y.z', password: 'x' }), contentType })
        expectStatus(r, 415, `${method} ${path} ${contentType}`)
      }
      const anon = await call('POST', '/master/teams', undefined, { token: null, raw: '{"teamName":"x"}', contentType: 'text/plain' })
      expectStatus(anon, [401, 415], 'anonymous text/plain')
    })
    test('error responses carry CORS headers for the web origin, so the browser can read them (413, 415, 401, 422)', async () => {
      const origin = { origin: WEB_ORIGIN }
      const big = new Uint8Array(6 * 1024 * 1024).fill(0x61)
      const cases: Array<[string, Res, number]> = [
        ['413 oversize', await call('POST', '/master/teams', undefined, { raw: big, headers: origin }), 413],
        ['415 text/plain', await call('POST', '/master/teams', undefined, { raw: '{"teamName":"x"}', contentType: 'text/plain', headers: origin }), 415],
        ['415 login', await call('POST', '/auth/login', undefined, { token: null, raw: '{}', contentType: 'text/plain', headers: origin }), 415],
        ['401', await get('/agreements', { token: null, headers: origin }), 401],
        ['422', await post('/master/teams', { teamName: '' }, { headers: origin }), 422],
      ]
      for (const [label, res, status] of cases) {
        expectStatus(res, status, label)
        expect(res.headers.get('access-control-allow-origin'), label).toBe(WEB_ORIGIN)
      }
      const foreign = await call('POST', '/master/teams', undefined, { raw: '{}', contentType: 'text/plain', headers: { origin: 'https://evil.example' } })
      expectStatus(foreign, 415, 'foreign origin')
      expect(foreign.headers.get('access-control-allow-origin')).toBeNull()
    })
    test('empty body with JSON content type is 422 on required bodies, 2xx on optional archive bodies', async () => {
      expectStatus(await post('/master/teams', undefined, { raw: '', contentType: 'application/json' }), [400, 422])
      const t = await post('/master/teams', { teamName: uniq('arch') })
      expectStatus(await post(`/master/teams/${t.json.internalTeamId}/archive`, undefined, { raw: '', contentType: 'application/json' }), 200)
    })
    test('clone with no body works: the spec marks the body optional', async () => {
      const v = await newVersion()
      const r = await post(`/agreements/${v.agreementId}/versions`, undefined, { contentType: null })
      expectStatus(r, 201, 'clone without body')
    })
    test('clone with versionTitle "" must not create a version with an empty title', async () => {
      const v = await newVersion()
      const r = await post(`/agreements/${v.agreementId}/versions`, { versionTitle: '' })
      if (r.status === 201) {
        const titles = r.json.versions.map((x: any) => x.versionTitle)
        expect(titles, 'empty versionTitle stored').not.toContain('')
      } else expectStatus(r, 422)
    })
    test('unknown fields are dropped and never reach the audit log', async () => {
      const r = await post('/master/teams', { teamName: uniq('extra'), isAdmin: true, archivedAt: '2020-01-01', internalTeamId: 1, __proto__: { polluted: 1 } })
      expectStatus(r, 201)
      const audit = await get('/audit?limit=5')
      const row = audit.json.items.find((x: any) => x.entityType === 'internal_team' && x.entityId === r.json.internalTeamId)
      expect(Object.keys(row.details).sort()).toEqual(['teamName'])
    })
  })

  describe('A11 XSS sinks', () => {
    test('XSS stored verbatim in documentBody with format HTML (the API is not the sanitiser)', async () => {
      const html = '<img src=x onerror=alert(1)><svg onload=alert(2)>'
      const r = await createAgreement({ documentBody: html, documentFormatCode: 'HTML' })
      expectStatus(r, 201)
      expect(r.json.versions[0].documentBody).toBe(html)
      expect(r.headers.get('content-type') ?? '').toContain('application/json')
      expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    })
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// B. Combinations
// ═════════════════════════════════════════════════════════════════════════════

describeNormal('B. combinations', () => {
  test('B1 agreement create matrix: type x format x RACI shape', async () => {
    const types: Array<[unknown, boolean]> = [['SLA', true], ['OLA', true], ['sla', false], ['', false], [null, false], ['XLA', false]]
    const formats: Array<[unknown, boolean]> = [['MARKDOWN', true], ['HTML', true], ['TEXT', true], [undefined, true], ['markdown', false], [null, false]]
    const racis: Array<[string, unknown, boolean]> = [
      ['oneA', [{ roleCode: 'A', internalTeamId: 0 }], true],
      ['A+R+C+I', [{ roleCode: 'A', internalTeamId: 0 }, { roleCode: 'R', clientId: -1 }, { roleCode: 'C', supplierId: -2 }, { roleCode: 'I', internalTeamId: 0 }], true],
      ['zeroA', [{ roleCode: 'R', internalTeamId: 0 }], false],
      ['twoA', [{ roleCode: 'A', internalTeamId: 0 }, { roleCode: 'A', clientId: -1 }], false],
      ['lowercase a', [{ roleCode: 'a', internalTeamId: 0 }], false],
      ['no target', [{ roleCode: 'A' }], false],
      ['empty', [], false],
    ]
    const fill = (list: any) =>
      (list as any[]).map((e) => {
        const o = { ...e }
        if (o.internalTeamId === 0) o.internalTeamId = fx.teamId
        if (o.clientId === -1) o.clientId = fx.clientId
        if (o.supplierId === -2) o.supplierId = fx.supplierId
        return o
      })
    const failures: string[] = []
    for (const [type, typeOk] of types) {
      for (const [format, formatOk] of formats) {
        for (const [rname, raci, raciOk] of racis) {
          const body: Record<string, unknown> = { agreementTypeCode: type, raciAssignments: fill(raci) }
          if (format !== undefined) body.documentFormatCode = format
          const r = await createAgreement(body)
          const expected = typeOk && formatOk && raciOk ? 201 : 422
          if (r.status !== expected || LEAK.test(r.text)) failures.push(`${JSON.stringify(type)}/${JSON.stringify(format)}/${rname}: expected ${expected}, got ${describeRes(r)}`)
        }
      }
    }
    expect(failures).toEqual([])
  }, 120_000)

  test('B2 duplicate RACI entry (same role, same team twice) is rejected', async () => {
    const r = await put(`/agreement-versions/${fx.versionId}/raci`, {
      assignments: [
        { roleCode: 'A', internalTeamId: fx.teamId },
        { roleCode: 'R', internalTeamId: fx.team2Id },
        { roleCode: 'R', internalTeamId: fx.team2Id },
      ],
    })
    expectStatus(r, 422, 'duplicate R/team2')
  })

  test('B3 one RACI assignment that targets a team AND a client AND a supplier is rejected', async () => {
    const r = await put(`/agreement-versions/${fx.versionId}/raci`, {
      assignments: [{ roleCode: 'A', internalTeamId: fx.teamId, clientId: fx.clientId, supplierId: fx.supplierId }],
    })
    expectStatus(r, 422, 'multi-target assignment')
  })

  test('B4 measure RACI: same rules (exactly one A, a target, no duplicates)', async () => {
    const base = `/agreement-versions/${fx.versionId}/measures/${fx.measureId}/raci`
    expectStatus(await put(base, { assignments: [] }), 422, 'empty')
    expectStatus(await put(base, { assignments: [{ roleCode: 'A', internalTeamId: fx.teamId }, { roleCode: 'A', internalTeamId: fx.team2Id }] }), 422, 'two A')
    expectStatus(await put(base, { assignments: [{ roleCode: 'A', internalTeamId: fx.teamId }] }), 200, 'one A')
    expectStatus(await put(base, { assignments: [{ roleCode: 'A', internalTeamId: fx.teamId }, { roleCode: 'I', clientId: fx.clientId }, { roleCode: 'I', clientId: fx.clientId }] }), 422, 'duplicate I/client')
  })

  test('B5 party link whose partyType does not match its target is rejected', async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['CLIENT with only supplierId', { partyType: 'CLIENT', roleLabel: 'x', supplierId: fx.supplierId }],
      ['TEAM with no ids', { partyType: 'TEAM', roleLabel: 'x' }],
      ['SUPPLIER with clientId', { partyType: 'SUPPLIER', roleLabel: 'x', clientId: fx.clientId }],
    ]
    const failures: string[] = []
    for (const [name, link] of cases) {
      const r = await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', partyLinks: [link] })
      if (r.status !== 422) failures.push(`${name}: ${describeRes(r).slice(0, 80)}`)
    }
    expect(failures).toEqual([])
  })

  test('B6 user create matrix: isAdmin type x password policy', async () => {
    const admins: Array<[unknown, boolean]> = [[true, true], [false, true], [undefined, true], ['true', false], [1, false], [null, false]]
    const pws: Array<[string, boolean]> = [['GoodPassword123', true], ['Short1', false], ['nodigitsatall!', false], ['123456789012', false], [`a1${'x'.repeat(1023)}`, false]]
    const failures: string[] = []
    for (const [isAdmin, adminOk] of admins) {
      for (const [pw, pwOk] of pws) {
        const body: Record<string, unknown> = { fullName: 'Matrix', emailAddress: `${uniq('mx')}@example.test`, password: pw }
        if (isAdmin !== undefined) body.isAdmin = isAdmin
        const r = await post('/master/users', body)
        const expected = adminOk && pwOk ? 201 : 422
        if (r.status !== expected || LEAK.test(r.text)) failures.push(`isAdmin=${JSON.stringify(isAdmin)} pw=${pw.slice(0, 15)}: expected ${expected}, got ${describeRes(r).slice(0, 120)}`)
      }
    }
    expect(failures).toEqual([])
  }, 60_000)

  test('B7 status x approver list combinations are 422/409, never 500', async () => {
    const v = await newVersion()
    await put(`/agreement-versions/${v.versionId}`, { versionTitle: 'v', effectiveFrom: '2030-01-01' })
    const combos: Array<[unknown, unknown, number[]]> = [
      ['UNDER_REVIEW', [], [422]],
      ['UNDER_REVIEW', [fx.adminId], [422]],
      ['UNDER_REVIEW', [2147483647], [422]],
      ['UNDER_REVIEW', [0], [422]],
      ['UNDER_REVIEW', Array.from({ length: 51 }, (_, i) => i + 1), [422]],
      ['under_review', [1], [422]],
      ['APPROVED', [], [422]],
      ['ACTIVE', undefined, [422]],
      [null, undefined, [422]],
    ]
    for (const [statusCode, approverUserIds, expected] of combos) {
      const body: Record<string, unknown> = { statusCode }
      if (approverUserIds !== undefined) body.approverUserIds = approverUserIds
      expectStatus(await post(`/agreement-versions/${v.versionId}/status`, body), expected, JSON.stringify(body).slice(0, 80))
    }
  })

  test('B8 includeArchived x archived state', async () => {
    const m = await createMeasure(fx.versionId, {})
    const id = m.json.agreementMeasureId
    expectStatus(await post(`/agreement-versions/${fx.versionId}/measures/${id}/archive`, { reason: "'; --" }), 200)
    const withA = await get(`/agreement-versions/${fx.versionId}/measures?includeArchived=true`)
    const without = await get(`/agreement-versions/${fx.versionId}/measures?includeArchived=false`)
    const dflt = await get(`/agreement-versions/${fx.versionId}/measures`)
    expect(withA.json.items.some((x: any) => x.agreementMeasureId === id)).toBe(true)
    expect(without.json.items.some((x: any) => x.agreementMeasureId === id)).toBe(false)
    expect(dflt.json.items.some((x: any) => x.agreementMeasureId === id)).toBe(false)
    expectStatus(await post(`/agreement-versions/${fx.versionId}/measures/${id}/archive`, {}), 409, 're-archive')
    expectStatus(await put(`/agreement-versions/${fx.versionId}/measures/${id}`, { measureName: 'x' }), 409, 'edit archived')
  })

  test('B9 case/accent variants of a unique name give a clean 409 or 201, never 500', async () => {
    const base = uniq('Resume')
    expectStatus(await createMeasure(fx.versionId, { measureName: base }), 201)
    for (const variant of [base.toUpperCase(), base.replace('e', 'é'), `${base} `]) {
      expectStatus(await createMeasure(fx.versionId, { measureName: variant }), [201, 409], variant)
    }
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// C. Property-based
// ═════════════════════════════════════════════════════════════════════════════

describeNormal('C. properties', () => {
  test(`C1 no hostile value in any measure field yields 500 or a leak (${fc ? 'fast-check' : 'seeded PRNG'})`, async () => {
    const fields = ['measureCategoryId', 'measureName', 'measureDescription', 'measurementUnitId', 'targetValue', 'thresholdValue', 'formula', 'measurementSource', 'measurementFrequencyId', 'reportingPeriod', 'sortOrder']
    const bad: string[] = []
    await forAll(
      150,
      (fc) => fc.tuple(fc.constantFrom(...fields), fc.oneof(fc.constantFrom(...HOSTILE), fc.anything(), fc.string({ unit: 'binary', maxLength: 300 }), fc.double(), fc.integer())),
      (rand) => [fields[Math.floor(rand() * fields.length)], randomHostile(rand)] as [string, unknown],
      async ([field, value]) => {
        const body: Record<string, unknown> = { measureName: uniq('fz'), [field]: value }
        const r = await post(`/agreement-versions/${fx.versionId}/measures`, body)
        if (r.status >= 500 || LEAK.test(r.text)) bad.push(`${field}=${JSON.stringify(value)?.slice(0, 60)} -> ${describeRes(r).slice(0, 100)}`)
      },
    )
    expect(bad).toEqual([])
  }, 300_000)

  test('C2 no hostile value in any agreement/version/master field yields 500 or a leak', async () => {
    const targets: Array<[string, string, () => Record<string, unknown>, string[]]> = [
      ['POST', '/agreements', () => ({ agreementTypeCode: 'SLA', agreementCode: uniq('FZ'), agreementTitle: 't', versionTitle: 'v', raciAssignments: [{ roleCode: 'A', internalTeamId: fx.teamId }] }),
        ['agreementTypeCode', 'agreementCode', 'agreementTitle', 'clientId', 'owningTeamId', 'versionTitle', 'summaryOfChanges', 'documentBody', 'documentFormatCode', 'effectiveFrom', 'reviewDueDate', 'ownerTeamId', 'serviceIds', 'partyLinks', 'raciAssignments']],
      ['PUT', `/agreement-versions/{v}`, () => ({ versionTitle: 'v' }), ['versionTitle', 'summaryOfChanges', 'effectiveFrom', 'reviewDueDate', 'ownerTeamId', 'serviceIds', 'partyLinks', 'raciAssignments', 'documentFormatCode']],
      ['POST', '/master/teams', () => ({ teamName: uniq('fz') }), ['teamName', 'description', 'buId']],
      ['POST', '/master/services', () => ({ serviceName: uniq('fz') }), ['serviceName', 'serviceDescription', 'serviceCategoryId', 'serviceOwnerTeamId']],
      ['POST', '/master/users', () => ({ fullName: 'f', emailAddress: `${uniq('fz')}@x.test`, password: 'GoodPassword123' }), ['fullName', 'emailAddress', 'password', 'internalTeamId', 'teamRoleId', 'isAdmin']],
      ['POST', '/master/business-units', () => ({ clientId: fx.clientId, buName: uniq('fz') }), ['clientId', 'buName', 'description']],
      ['POST', '/agreement-versions/{v}/status', () => ({ statusCode: 'DRAFT' }), ['statusCode', 'comment', 'approverUserIds']],
    ]
    const bad: string[] = []
    const rand = mulberry32(FC_SEED + 1)
    for (const [method, pathT, base, fields] of targets) {
      for (let i = 0; i < 40; i++) {
        const field = fields[Math.floor(rand() * fields.length)]
        const value = fc && rand() < 0.5 ? fc.sample(fc.anything(), { numRuns: 1, seed: FC_SEED + i })[0] : randomHostile(rand)
        const body = { ...base(), [field]: value }
        const r = await call(method, pathT.replace('{v}', String(fx.versionId)), body)
        if (r.status >= 500 || LEAK.test(r.text)) bad.push(`${method} ${pathT} ${field}=${JSON.stringify(value)?.slice(0, 50)} -> ${describeRes(r).slice(0, 90)}`)
      }
    }
    // Restore the fixture version's RACI in case a fuzz case replaced it.
    await put(`/agreement-versions/${fx.versionId}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: fx.teamId }] })
    expect(bad).toEqual([])
  }, 300_000)

  test('C3 random unicode text round-trips losslessly through measure description and name', async () => {
    const bad: string[] = []
    await forAll(
      120,
      (fc) => fc.string({ unit: 'binary', maxLength: 200 }),
      (rand) => randomUnicode(rand, 200),
      async (s: string) => {
        // Cut by code points: s.slice(0, 60) could split a surrogate pair and send invalid Unicode.
        const name = `${uniq('u')}|${Array.from(s).slice(0, 60).join('')}`
        if (name.length > 255) return
        const r = await createMeasure(fx.versionId, { measureName: name, measureDescription: s })
        if (r.status !== 201) {
          bad.push(`create ${JSON.stringify(s).slice(0, 60)} -> ${describeRes(r).slice(0, 100)}`)
          return
        }
        const m = await measureById(fx.versionId, r.json.agreementMeasureId)
        if (m.measureName !== name || m.measureDescription !== s) bad.push(`mismatch for ${JSON.stringify(s).slice(0, 60)}`)
      },
    )
    expect(bad).toEqual([])
  }, 300_000)

  test('C4 decimals within DECIMAL(18,4) round-trip exactly; outside are 422', async () => {
    const bad: string[] = []
    const gen = (rand: () => number) => {
      const intLen = Math.floor(rand() * 16) // 0..15 digits (15 is out of range)
      const fracLen = Math.floor(rand() * 6) // 0..5 (5 is out of range)
      let int = ''
      for (let i = 0; i < Math.max(1, intLen); i++) int += Math.floor(rand() * 10)
      let frac = ''
      for (let i = 0; i < fracLen; i++) frac += Math.floor(rand() * 10)
      return `${rand() < 0.3 ? '-' : ''}${int}${frac ? `.${frac}` : ''}`
    }
    await forAll(
      150,
      (fc) => fc.tuple(fc.boolean(), fc.stringMatching(/^[0-9]{1,15}$/), fc.stringMatching(/^[0-9]{0,5}$/)).map(([neg, i, f]: [boolean, string, string]) => `${neg ? '-' : ''}${i}${f ? `.${f}` : ''}`),
      gen,
      async (s: string) => {
        const c = canonDecimal(s) as string
        const [ip, fp = ''] = c.replace('-', '').split('.')
        const valid = ip.length <= 14 && fp.length <= 4
        const r = await createMeasure(fx.versionId, { targetValue: s, thresholdValue: s })
        if (valid) {
          if (r.status !== 201) return void bad.push(`${s} -> ${describeRes(r).slice(0, 80)}`)
          const m = await measureById(fx.versionId, r.json.agreementMeasureId)
          if (canonDecimal(m.targetValue) !== c || canonDecimal(m.thresholdValue) !== c) bad.push(`${s} stored as ${m.targetValue}`)
        } else if (r.status !== 422) bad.push(`${s} (out of range) -> ${describeRes(r).slice(0, 80)}`)
      },
    )
    expect(bad).toEqual([])
  }, 300_000)

  test('C5 date validity: 200 iff a real calendar date, and it round-trips', async () => {
    const bad: string[] = []
    const gen = (rand: () => number) => {
      const y = String(1000 + Math.floor(rand() * 9000))
      const m = String(1 + Math.floor(rand() * 13)).padStart(2, '0')
      const d = String(1 + Math.floor(rand() * 31)).padStart(2, '0')
      return `${y}-${m}-${d}`
    }
    await forAll(
      150,
      (fc) => fc.tuple(fc.integer({ min: 1000, max: 9999 }), fc.integer({ min: 0, max: 13 }), fc.integer({ min: 0, max: 32 }))
        .map(([y, m, d]: number[]) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`),
      gen,
      async (s: string) => {
        const r = await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v1', reviewDueDate: s })
        const real = isRealDate(s)
        if (real) {
          const v = r.json?.versions?.find((x: any) => x.agreementVersionId === fx.versionId)
          if (r.status !== 200 || v?.reviewDueDate !== s) bad.push(`${s} -> ${describeRes(r).slice(0, 80)}`)
        } else if (r.status !== 422) bad.push(`${s} (invalid) -> ${describeRes(r).slice(0, 80)}`)
      },
    )
    expect(bad).toEqual([])
  }, 300_000)

  test('C6 response shapes match the spec (error envelope, AuthUser, ISO timestamps, date-only dates)', async () => {
    const lr = await login(ADMIN_EMAIL, ADMIN_PASSWORD)
    expect(typeof lr.json.token).toBe('string')
    const u = lr.json.user
    expect(typeof u.userAccountId).toBe('number')
    expect(typeof u.fullName).toBe('string')
    expect(typeof u.emailAddress).toBe('string')
    expect(typeof u.isAdmin).toBe('boolean')
    expect(u.internalTeamId === null || typeof u.internalTeamId === 'number').toBe(true)
    const me = await get('/auth/me')
    expect(Object.keys(me.json.user).sort()).toEqual(['emailAddress', 'fullName', 'internalTeamId', 'isAdmin', 'userAccountId'])

    const m = await createMeasure(fx.versionId, {})
    expect(Object.keys(m.json)).toEqual(['agreementMeasureId'])
    expect(Number.isInteger(m.json.agreementMeasureId)).toBe(true)

    const d = await get(`/agreements/${fx.agreementId}`)
    for (const v of d.json.versions) {
      for (const k of ['createdAt', 'updatedAt']) expect(v[k], k).toMatch(ISO_UTC)
      for (const k of ['effectiveFrom', 'reviewDueDate']) if (v[k] !== null) expect(v[k], k).toMatch(DATE_ONLY)
      for (const meas of v.measures) expect(meas.createdAt).toMatch(ISO_UTC)
    }
    const h = await get('/health')
    expect(h.json.ok).toBe(true)
    expect(h.json.timestamp).toMatch(ISO_UTC)
    // Every error kind uses the { message, error } envelope.
    for (const r of [await get('/agreements/0'), await get('/agreements', { token: 'garbage' }), await post('/master/teams', {}), await post('/master/teams', undefined, { raw: '{' })]) {
      expect(r.status).toBeGreaterThanOrEqual(400)
      expectClean(r)
    }
  })

  test('C7 repeated identical PUTs are idempotent (measure, version, master)', async () => {
    const strip = (o: any) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'updatedAt' ? undefined : v)))
    const mBody = { measureName: uniq('idem'), targetValue: '12.5000', measureDescription: 'é😀\r\n', sortOrder: 3, measurementUnitId: fx.unitId }
    const created = await createMeasure(fx.versionId, mBody)
    const id = created.json.agreementMeasureId
    const r1 = await put(`/agreement-versions/${fx.versionId}/measures/${id}`, mBody)
    const s1 = strip(await measureById(fx.versionId, id))
    const r2 = await put(`/agreement-versions/${fx.versionId}/measures/${id}`, mBody)
    const s2 = strip(await measureById(fx.versionId, id))
    expectStatus(r1, 200)
    expectStatus(r2, 200)
    expect(s2).toEqual(s1)

    const vBody = { versionTitle: 'idem', summaryOfChanges: 's', effectiveFrom: '2030-02-02', serviceIds: [fx.serviceId, fx.serviceId], partyLinks: [{ partyType: 'TEAM', roleLabel: 'r', internalTeamId: fx.teamId }], raciAssignments: [{ roleCode: 'A', internalTeamId: fx.teamId }] }
    const p1 = await put(`/agreement-versions/${fx.versionId}`, vBody)
    const p2 = await put(`/agreement-versions/${fx.versionId}`, vBody)
    expectStatus(p1, 200)
    expectStatus(p2, 200)
    const norm = (r: Res) => {
      const v = r.json.versions.find((x: any) => x.agreementVersionId === fx.versionId)
      const o = strip(v)
      // Replaced rows get new ids; compare content only.
      o.raciAssignments = o.raciAssignments.map(({ agreementRaciId, ...rest }: any) => rest)
      o.parties = o.parties.map(({ agreementPartyId, createdAt, ...rest }: any) => rest)
      return o
    }
    expect(norm(p2)).toEqual(norm(p1))

    const t = await post('/master/teams', { teamName: uniq('idem') })
    const tBody = { teamName: uniq('idem2'), description: 'x' }
    expectStatus(await put(`/master/teams/${t.json.internalTeamId}`, tBody), 200)
    const t1 = strip(await teamById(t.json.internalTeamId))
    expectStatus(await put(`/master/teams/${t.json.internalTeamId}`, tBody), 200)
    expect(strip(await teamById(t.json.internalTeamId))).toEqual(t1)
  })
})

// ═════════════════════════════════════════════════════════════════════════════
// F. Resource abuse and dependency failure
// ═════════════════════════════════════════════════════════════════════════════

describeNormal('F. resource abuse', () => {
  test('F1 unauthenticated 60 MB body is refused with 413 before it is buffered and parsed', async () => {
    const raw = `{"teamName":"${'a'.repeat(60 * 1024 * 1024)}"}`
    const r = await post('/master/teams', undefined, { raw, token: null, timeoutMs: 60_000 })
    expect(r.status, describeRes(r)).toBe(413)
  }, 90_000)

  test('F2 authenticated 20 MB body (well above any legal request) is 413', async () => {
    const raw = `{"versionTitle":"v","documentBody":"${'a'.repeat(20 * 1024 * 1024)}"}`
    const r = await put(`/agreement-versions/${fx.versionId}`, undefined, { raw, timeoutMs: 60_000 })
    expect([413, 422], describeRes(r)).toContain(r.status)
  }, 90_000)

  test('F3 deeply nested JSON (10k and 100k levels) is a clean 4xx and the server stays up', async () => {
    for (const depth of [10_000, 100_000]) {
      const raw = `{"teamName":${'['.repeat(depth)}${']'.repeat(depth)}}`
      const r = await post('/master/teams', undefined, { raw })
      expectStatus(r, [400, 413, 422], `depth ${depth}`)
      const obj = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`
      expectStatus(await post('/auth/login', undefined, { raw: obj, token: null }), [400, 413, 422], `object depth ${depth}`)
    }
    expectStatus(await get('/health', { token: null }), 200)
  }, 60_000)

  test('F4 arrays with 100k items are rejected fast (serviceIds, approverUserIds, raci, partyLinks)', async () => {
    const big = Array.from({ length: 100_000 }, (_, i) => i + 1)
    const cases: Array<[string, () => Promise<Res>]> = [
      ['serviceIds', () => put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v', serviceIds: big })],
      ['approverUserIds', () => post(`/agreement-versions/${fx.versionId}/status`, { statusCode: 'UNDER_REVIEW', approverUserIds: big })],
      ['raci', () => put(`/agreement-versions/${fx.versionId}/raci`, { assignments: big.map(() => ({ roleCode: 'R', internalTeamId: fx.teamId })) })],
      ['partyLinks', () => put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v', partyLinks: big.map(() => ({ partyType: 'TEAM', roleLabel: 'x' })) })],
    ]
    for (const [name, send] of cases) {
      const r = await send()
      expectStatus(r, 422, name)
      expect(r.ms, `${name} took ${r.ms.toFixed(0)} ms`).toBeLessThan(3000)
    }
  }, 60_000)

  test('F5 max-size legal arrays (500 serviceIds incl. duplicates) do not 500', async () => {
    const ids = Array.from({ length: 500 }, () => fx.serviceId)
    expectStatus(await put(`/agreement-versions/${fx.versionId}`, { versionTitle: 'v', serviceIds: ids }), 200)
  })

  test('F6a 400 concurrent agreement creates (16 in flight) never 500 (no unhandled deadlocks)', async () => {
    let next = 0
    const statuses: Record<string, number> = {}
    const worker = async () => {
      while (next < 400) {
        next++
        const r = await createAgreement({ reviewDueDate: '2020-01-01' })
        statuses[r.status] = (statuses[r.status] ?? 0) + 1
      }
    }
    await Promise.all(Array.from({ length: 16 }, worker))
    console.log('[F6a statuses]', JSON.stringify(statuses))
    expect(statuses).toEqual({ 201: 400 })
  }, 300_000)

  test(`F6b seed ${SEED_ROWS} agreements, then list endpoints stay fast and bounded`, async () => {
    if (SEED_ROWS > 0) {
      // Seeding retries 5xx so that F6b measures read latency even while F6a fails.
      let next = 0
      let gaveUp = 0
      const worker = async () => {
        while (next < SEED_ROWS) {
          next++
          for (let attempt = 0; attempt < 10; attempt++) {
            const r = await createAgreement({ reviewDueDate: '2020-01-01', documentBody: 'x'.repeat(2000) })
            if (r.status === 201) break
            if (attempt === 9) gaveUp++
          }
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker))
      expect(gaveUp).toBe(0)
    }
    const timings: Record<string, { ms: number; bytes: number }> = {}
    for (const p of ['/agreements?limit=1000', '/audit?limit=500', '/dashboard/reviews', '/bootstrap']) {
      const r = await get(p, { timeoutMs: 60_000 })
      expectStatus(r, 200, p)
      timings[p] = { ms: Math.round(r.ms), bytes: r.text.length }
    }
    console.log('[F6b latency]', JSON.stringify(timings))
    for (const [p, t] of Object.entries(timings)) expect(t.ms, `${p} ${t.ms} ms`).toBeLessThan(2000)
    // Unpaginated endpoints grow with the table: they must stay bounded.
    expect(timings['/dashboard/reviews'].bytes, 'dashboard/reviews is unbounded').toBeLessThan(2_000_000)
    expect(timings['/bootstrap'].bytes, 'bootstrap is unbounded').toBeLessThan(2_000_000)
  }, 600_000)

  test('F7 burst of 300 concurrent expensive list calls: no 5xx, p95 reported', async () => {
    const paths = ['/agreements?limit=1000', '/audit?limit=500', '/dashboard/reviews']
    const results = await Promise.all(Array.from({ length: 300 }, (_, i) => get(paths[i % paths.length], { timeoutMs: 120_000 }).catch((e) => ({ status: 0, text: String(e), ms: 0 }) as Res)))
    const fails = results.filter((r) => r.status !== 200)
    const ms = results.map((r) => r.ms).sort((a, b) => a - b)
    console.log('[F7 burst]', JSON.stringify({ n: results.length, fails: fails.length, p50: Math.round(ms[150]), p95: Math.round(ms[285]), max: Math.round(ms[299]) }))
    expect(fails.map((r) => describeRes(r).slice(0, 80))).toEqual([])
    expectStatus(await get('/health', { token: null }), 200)
  }, 300_000)
})

describeOutage('F. dependency failure (DB down)', () => {
  // Login needs the DB, so a token must be supplied for authenticated probes.
  const token = process.env.ADV_TOKEN ?? ''

  test('F8 /health reports the outage quickly with 503 and no leak', async () => {
    const r = await get('/health', { token: null, timeoutMs: 15_000 })
    expect(r.status, describeRes(r)).toBe(503)
    expect(r.ms).toBeLessThan(5000)
    expect(LEAK.test(r.text)).toBe(false)
  }, 20_000)

  test('F9 authenticated reads and writes fail fast with a clean 5xx (no hang, no leak)', async () => {
    for (const [m, p, b] of [['GET', '/agreements', undefined], ['GET', '/bootstrap', undefined], ['POST', '/master/teams', { teamName: 'x' }]] as const) {
      const started = performance.now()
      let r: Res
      try {
        r = await call(m, p, b, { token, timeoutMs: 15_000 })
      } catch (e) {
        throw new Error(`${m} ${p} hung for ${Math.round(performance.now() - started)} ms: ${e}`)
      }
      expect([500, 502, 503, 504], `${m} ${p} -> ${describeRes(r)}`).toContain(r.status)
      expect(r.ms, `${m} ${p}`).toBeLessThan(10_000)
      expect(LEAK.test(r.text), r.text).toBe(false)
    }
  }, 60_000)

  test('F11 a write (POST /agreements) fails fast with 503 and Retry-After', async () => {
    const r = await call('POST', '/agreements', {
      agreementTypeCode: 'SLA',
      agreementCode: uniq('DOWN'),
      agreementTitle: 'outage write',
      versionTitle: 'v1',
      raciAssignments: [{ roleCode: 'A', internalTeamId: 1 }],
    }, { token, timeoutMs: 15_000 })
    expect(r.status, describeRes(r)).toBe(503)
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(r.ms).toBeLessThan(10_000)
    expect(LEAK.test(r.text)).toBe(false)
  }, 20_000)

  test('F10 login fails fast with a clean 5xx (not 401, no hang)', async () => {
    const r = await post('/auth/login', { emailAddress: 'x@y.z', password: 'whatever12345' }, { token: null, timeoutMs: 15_000 })
    expect([500, 502, 503, 504], describeRes(r)).toContain(r.status)
    expect(LEAK.test(r.text)).toBe(false)
  }, 20_000)
})

// ═════════════════════════════════════════════════════════════════════════════
// F12. Writes in flight when the database stalls (ADV_DB_STATE=stalling)
// ═════════════════════════════════════════════════════════════════════════════

describeStall('F12. writes in flight when the DB stalls', () => {
  test('every POST /agreements sent around the stall ends quickly with 201 or 503, none hangs', async () => {
    console.log('ADV-STALL-READY')
    const started = performance.now()
    const pending: Array<Promise<{ sentAt: number; res: Res | null; error: string | null }>> = []
    // One write every 50 ms for 4 s; the runner pauses the DB about 1 s in,
    // so some writes are mid-transaction (START TRANSACTION, INSERT, COMMIT)
    // when it stops answering.
    while (performance.now() - started < 4000) {
      const sentAt = performance.now() - started
      pending.push(
        createAgreement().then(
          (res) => ({ sentAt, res, error: null }),
          (e) => ({ sentAt, res: null, error: String(e) }),
        ),
      )
      await Bun.sleep(50)
    }
    const results = await Promise.all(pending)
    const hung = results.filter((x) => x.res === null)
    expect(hung.map((x) => `${Math.round(x.sentAt)} ms: ${x.error}`)).toEqual([])
    const statuses = results.map((x) => x.res!.status)
    for (const x of results) {
      expect([201, 503], describeRes(x.res!)).toContain(x.res!.status)
      // DB_QUERY_TIMEOUT_MS (8 s) bounds every statement, START TRANSACTION and COMMIT included.
      expect(x.res!.ms, `write sent at ${Math.round(x.sentAt)} ms`).toBeLessThan(12_000)
      expect(LEAK.test(x.res!.text)).toBe(false)
    }
    expect(statuses).toContain(201)
    expect(statuses).toContain(503)
  }, 60_000)
})
