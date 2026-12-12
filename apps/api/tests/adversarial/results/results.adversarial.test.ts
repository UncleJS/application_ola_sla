// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Adversarial tests for measure results (KPI actuals), CSV import and the
 * compliance dashboard, asserted against apps/api/openapi.yaml. Failing tests
 * are findings.
 *
 * NOT part of `bun run test` (that only runs `src/`), and every test is
 * skipped unless ADV_API_URL is set. Needs a THROWAWAY stack (see
 * tests/adversarial/auth for how to start one): it creates teams, users and
 * agreements, approves versions and archives an agreement.
 *
 * Run (inside the API container):
 *   ADV_API_URL=http://127.0.0.1:10201 ADV_ADMIN_EMAIL=admin@advtest.local \
 *   ADV_ADMIN_PASSWORD=... bun test tests/adversarial/results
 */

import { beforeAll, describe, expect, test } from 'bun:test'

const BASE = process.env.ADV_API_URL?.replace(/\/$/, '')
const ADMIN_EMAIL = process.env.ADV_ADMIN_EMAIL ?? ''
const ADMIN_PASSWORD = process.env.ADV_ADMIN_PASSWORD ?? ''

const suite = BASE ? describe : describe.skip

type Res = { status: number; body: any; text: string }

async function call(method: string, path: string, opts: { token?: string; body?: unknown; raw?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = {}
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  let payload: string | undefined
  if (opts.raw !== undefined) payload = opts.raw
  else if (opts.body !== undefined) payload = JSON.stringify(opts.body)
  if (payload !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, body, text }
}

const get = (path: string, token?: string) => call('GET', path, { token })
const post = (path: string, body: unknown, token?: string) => call('POST', path, { body, token })
const put = (path: string, body: unknown, token?: string) => call('PUT', path, { body, token })

function expectStatus(res: Res, ...allowed: number[]) {
  if (!allowed.includes(res.status)) {
    throw new Error(`expected status ${allowed.join('|')}, got ${res.status}: ${res.text.slice(0, 400)}`)
  }
}

const RUN = Date.now().toString(36)
const PW = `Adv${RUN}Passw0rd`
const today = () => new Date().toISOString().slice(0, 10)
const mail = (name: string) => `${name}-res-${RUN}@advtest.local`
/** First day of the month `back` months ago, and its last day (UTC). */
function monthPeriod(back: number) {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back + 1, 0))
  return { periodStart: start.toISOString().slice(0, 10), periodEnd: end.toISOString().slice(0, 10) }
}

const ctx = {
  admin: '',
  t1: 0,
  t2: 0,
  owner: '',
  outsider: '',
  approver: { id: 0, token: '' },
  seq: 0,
}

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
  const { token, user } = await login(mail(key), PW)
  return { id: user.userAccountId, token }
}

/** An agreement owned by team 1 with one version: DRAFT, or APPROVED with its measures. */
async function agreementWithMeasures(names: string[], approve: boolean, measure: Record<string, unknown> = {}) {
  ctx.seq += 1
  const created = await post('/agreements', {
    agreementTypeCode: 'OLA',
    agreementCode: `ADVR-${RUN}-${ctx.seq}`,
    agreementTitle: `Adversarial results ${ctx.seq}`,
    owningTeamId: ctx.t1,
    versionTitle: 'v1',
    effectiveFrom: today(),
    raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }],
  }, ctx.owner)
  expectStatus(created, 201)
  const agreementId = Number(created.body.agreement.agreementId)
  const versionId = Number(created.body.versions[0].agreementVersionId)
  const measureIds: number[] = []
  for (const measureName of names) {
    const res = await post(`/agreement-versions/${versionId}/measures`, { measureName, targetValue: '99.9', thresholdValue: '99.5', ...measure }, ctx.owner)
    expectStatus(res, 201)
    const id = Number(res.body.agreementMeasureId)
    expectStatus(await put(`/agreement-versions/${versionId}/measures/${id}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }] }, ctx.owner), 200)
    measureIds.push(id)
  }
  if (approve) {
    expectStatus(await post(`/agreement-versions/${versionId}/status`, { statusCode: 'UNDER_REVIEW', approverUserIds: [ctx.approver.id] }, ctx.owner), 200)
    expectStatus(await post(`/agreement-versions/${versionId}/approvals`, { decision: 'APPROVED' }, ctx.approver.token), 200)
  }
  return { agreementId, versionId, measureIds }
}

const csv = (...lines: string[]) => `${lines.join('\n')}\n`

suite('adversarial measure results', () => {
  beforeAll(async () => {
    ctx.admin = (await login(ADMIN_EMAIL, ADMIN_PASSWORD)).token
    ctx.t1 = await createTeam('adv-res-t1')
    ctx.t2 = await createTeam('adv-res-t2')
    ctx.owner = (await createUser('owner', ctx.t1)).token
    ctx.outsider = (await createUser('outsider', ctx.t2)).token
    ctx.approver = await createUser('approver', ctx.t2)
  }, 120_000)

  test('anonymous requests are 401', async () => {
    const routes: [string, string, unknown?][] = [
      ['GET', '/measures/1/results'],
      ['POST', '/measures/1/results', { periodStart: '2026-01-01', periodEnd: '2026-01-31', actualValue: 1 }],
      ['POST', '/measures/1/results/1/archive', {}],
      ['POST', '/measures/1/results/1/restore'],
      ['POST', '/measures/1/results/import', { csv: 'a' }],
      ['POST', '/agreement-versions/1/results/import', { csv: 'a' }],
      ['GET', '/dashboard/compliance'],
    ]
    for (const [method, path, body] of routes) {
      expect({ path, status: (await call(method, path, { body })).status }).toEqual({ path, status: 401 })
    }
  })

  test('results cannot be recorded on a draft version', async () => {
    const { versionId, measureIds: [m] } = await agreementWithMeasures(['draft-m'], false)
    expect((await post(`/measures/${m}/results`, { ...monthPeriod(1), actualValue: 1 }, ctx.owner)).status).toBe(409)
    expect((await post(`/measures/${m}/results/import`, { csv: csv('period_start,period_end,actual_value', '2026-01-01,2026-01-31,1') }, ctx.owner)).status).toBe(409)
    expect((await post(`/agreement-versions/${versionId}/results/import`, { csv: 'measure_name,period_start,period_end,actual_value\n' }, ctx.owner)).status).toBe(409)
    const read = await get(`/measures/${m}/results`, ctx.owner)
    expectStatus(read, 200)
    expect(read.body.measure.canRecord).toBe(false)
  }, 60_000)

  test('results cannot be recorded on a draft that was retired without approval', async () => {
    const { versionId, measureIds: [m] } = await agreementWithMeasures(['retired-draft-m'], false)
    expectStatus(await post(`/agreement-versions/${versionId}/status`, { statusCode: 'RETIRED' }, ctx.owner), 200)
    expect((await post(`/measures/${m}/results`, { ...monthPeriod(1), actualValue: 1 }, ctx.owner)).status).toBe(409)
    expect((await post(`/measures/${m}/results/import`, { csv: csv('period_start,period_end,actual_value', '2026-01-01,2026-01-31,1') }, ctx.owner)).status).toBe(409)
    expect((await post(`/agreement-versions/${versionId}/results/import`, { csv: 'measure_name,period_start,period_end,actual_value\n' }, ctx.owner)).status).toBe(409)
    const read = await get(`/measures/${m}/results`, ctx.owner)
    expectStatus(read, 200)
    expect(read.body.measure.versionStatusCode).toBe('RETIRED')
    expect(read.body.measure.canRecord).toBe(false)
  }, 60_000)

  test('results cannot be recorded on a rejected version that was then retired', async () => {
    const { versionId, measureIds: [m] } = await agreementWithMeasures(['retired-rejected-m'], false)
    expectStatus(await post(`/agreement-versions/${versionId}/status`, { statusCode: 'UNDER_REVIEW', approverUserIds: [ctx.approver.id] }, ctx.owner), 200)
    expectStatus(await post(`/agreement-versions/${versionId}/approvals`, { decision: 'REJECTED', comment: 'no' }, ctx.approver.token), 200)
    expectStatus(await post(`/agreement-versions/${versionId}/status`, { statusCode: 'RETIRED' }, ctx.owner), 200)
    expect((await post(`/measures/${m}/results`, { ...monthPeriod(1), actualValue: 1 }, ctx.owner)).status).toBe(409)
    const read = await get(`/measures/${m}/results`, ctx.owner)
    expectStatus(read, 200)
    expect(read.body.measure.canRecord).toBe(false)
  }, 60_000)

  test('results can still be recorded on an approved version after it is retired', async () => {
    const { versionId, measureIds: [m] } = await agreementWithMeasures(['retired-approved-m'], true)
    expectStatus(await post(`/agreement-versions/${versionId}/status`, { statusCode: 'RETIRED' }, ctx.owner), 200)
    const read = await get(`/measures/${m}/results`, ctx.owner)
    expectStatus(read, 200)
    expect(read.body.measure.versionStatusCode).toBe('RETIRED')
    expect(read.body.measure.canRecord).toBe(true)
    expect((await post(`/measures/${m}/results`, { ...monthPeriod(1), actualValue: 99.95 }, ctx.owner)).status).toBe(201)
  }, 60_000)

  describe('on an approved version', () => {
    let versionId = 0
    let m1 = 0
    let m2 = 0
    beforeAll(async () => {
      const a = await agreementWithMeasures(['Availability', 'Latency'], true)
      versionId = a.versionId
      ;[m1, m2] = a.measureIds
    }, 60_000)

    test('a member of another team cannot write (403) but can read', async () => {
      const body = { ...monthPeriod(1), actualValue: 1 }
      expect((await post(`/measures/${m1}/results`, body, ctx.outsider)).status).toBe(403)
      expect((await post(`/measures/${m1}/results/import`, { csv: 'x', dryRun: true }, ctx.outsider)).status).toBe(403)
      expect((await post(`/agreement-versions/${versionId}/results/import`, { csv: 'x', dryRun: true }, ctx.outsider)).status).toBe(403)
      expectStatus(await get(`/measures/${m1}/results`, ctx.outsider), 200)
    })

    test('bad values are 422 and write nothing', async () => {
      const p = monthPeriod(2)
      const bad: Record<string, unknown>[] = [
        { ...p, actualValue: '1e5' },
        { ...p, actualValue: '123456789012345' },
        { ...p, actualValue: '1.23456' },
        { ...p, actualValue: 'NaN' },
        { ...p, actualValue: ' ' },
        { ...p, actualValue: 1, notes: 'x'.repeat(1001) },
        { periodStart: '2026-02-29', periodEnd: '2026-03-31', actualValue: 1 },
        { periodStart: '2026-1-01', periodEnd: '2026-01-31', actualValue: 1 },
        { periodStart: p.periodEnd, periodEnd: p.periodStart, actualValue: 1 },
        { periodStart: '1999-12-01', periodEnd: '1999-12-31', actualValue: 1 },
        { periodStart: '2999-12-01', periodEnd: '2999-12-31', actualValue: 1 },
        { periodStart: p.periodStart, actualValue: 1 },
        { ...p, actualValue: true },
        { ...p, actualValue: null },
      ]
      for (const body of bad) {
        const res = await post(`/measures/${m2}/results`, body, ctx.owner)
        expect({ body, status: res.status }).toEqual({ body, status: 422 })
      }
      const read = await get(`/measures/${m2}/results?includeArchived=true`, ctx.owner)
      expect(read.body.items).toHaveLength(0)
    })

    test('concurrent records of one period: exactly one wins', async () => {
      const body = { ...monthPeriod(3), actualValue: '99.95' }
      const results = await Promise.all(Array.from({ length: 8 }, () => post(`/measures/${m1}/results`, body, ctx.owner)))
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409, 409, 409])
      const read = await get(`/measures/${m1}/results`, ctx.owner)
      expect(read.body.items.filter((r: any) => r.periodStart === body.periodStart)).toHaveLength(1)
      expect(read.body.items[0].statusCode).toBe('MET')
    })

    test('concurrent overlapping imports: exactly one wins', async () => {
      const p = monthPeriod(4)
      const file = csv('period_start,period_end,actual_value', `${p.periodStart},${p.periodEnd},99.6`)
      const results = await Promise.all(Array.from({ length: 4 }, () => post(`/measures/${m1}/results/import`, { csv: file }, ctx.owner)))
      // The losers wait for the lock, then find the period taken: a row problem (422).
      expect(results.map((r) => r.status).sort()).toEqual([200, 422, 422, 422])
    })

    test('an import with one bad row writes nothing', async () => {
      const a = monthPeriod(5)
      const b = monthPeriod(6)
      const file = csv('period_start,period_end,actual_value,notes', `${a.periodStart},${a.periodEnd},99,ok`, `${b.periodStart},${b.periodEnd},oops,bad`)
      const dry = await post(`/measures/${m1}/results/import`, { csv: file, dryRun: true }, ctx.owner)
      expectStatus(dry, 200)
      expect(dry.body).toMatchObject({ dryRun: true, imported: 0, valid: false, problemCount: 1 })
      expect((await post(`/measures/${m1}/results/import`, { csv: file }, ctx.owner)).status).toBe(422)
      const read = await get(`/measures/${m1}/results`, ctx.owner)
      expect(read.body.items.some((r: any) => r.periodStart === a.periodStart)).toBe(false)
    })

    test('malformed and oversized files are 422', async () => {
      const path = `/measures/${m1}/results/import`
      const files = [
        '',
        'period_start,period_end,actual_value\n',
        'period_start,period_end,actual_value\n"2026-01-01,2026-01-31,1\n',
        'period_start,period_end,actual_value,actual_value\n2026-01-01,2026-01-31,1,1\n',
        'period_start,period_end,actual_value,measure_name\n2026-01-01,2026-01-31,1,x\n',
        `period_start,period_end,actual_value\n${'2001-01-01,2001-01-01,1\n'.repeat(2001)}`,
      ]
      for (const file of files) expect((await post(path, { csv: file, dryRun: true }, ctx.owner)).status).toBe(422)
      expect((await post(path, { csv: 'x'.repeat(1_000_001), dryRun: true }, ctx.owner)).status).toBe(422)
      expect((await post(path, { csv: 'x', dryRun: 'true' }, ctx.owner)).status).toBe(422)
      expect((await post(path, { dryRun: true }, ctx.owner)).status).toBe(422)
    })

    test('spreadsheet formulas in notes are stored as plain text', async () => {
      const p = monthPeriod(7)
      const res = await post(`/measures/${m2}/results`, { ...p, actualValue: 99.9, notes: '=HYPERLINK("http://x","y")' }, ctx.owner)
      expectStatus(res, 201)
      expect(res.body.items[0].notes).toBe('=HYPERLINK("http://x","y")')
    })

    test('version import cannot reach measures of another version', async () => {
      const other = await agreementWithMeasures(['Foreign'], true)
      const p = monthPeriod(8)
      const res = await post(`/agreement-versions/${versionId}/results/import`, {
        csv: csv('measure_name,period_start,period_end,actual_value', `Foreign,${p.periodStart},${p.periodEnd},1`),
        dryRun: true,
      }, ctx.owner)
      expectStatus(res, 200)
      expect(res.body.valid).toBe(false)
      const foreign = await get(`/measures/${other.measureIds[0]}/results`, ctx.owner)
      expect(foreign.body.items).toHaveLength(0)
    }, 60_000)

    test('a result id of another measure is 404 on archive and restore', async () => {
      const read = await get(`/measures/${m1}/results`, ctx.owner)
      const id = read.body.items[0].agreementMeasureResultId
      expect((await post(`/measures/${m2}/results/${id}/archive`, {}, ctx.owner)).status).toBe(404)
      expect((await post(`/measures/${m2}/results/${id}/restore`, undefined, ctx.owner)).status).toBe(404)
      expect((await post(`/measures/${m1}/results/abc/archive`, {}, ctx.owner)).status).toBe(404)
    })

    test('archive, re-record, then restoring the overlapping result is 409', async () => {
      const p = monthPeriod(9)
      const first = await post(`/measures/${m1}/results`, { ...p, actualValue: 90 }, ctx.owner)
      expectStatus(first, 201)
      const id = first.body.agreementMeasureResultId
      expect((await post(`/measures/${m1}/results/${id}/archive`, { reason: 'typo' }, ctx.owner)).status).toBe(200)
      expect((await post(`/measures/${m1}/results/${id}/archive`, {}, ctx.owner)).status).toBe(409)
      expectStatus(await post(`/measures/${m1}/results`, { ...p, actualValue: 99.95 }, ctx.owner), 201)
      expect((await post(`/measures/${m1}/results/${id}/restore`, undefined, ctx.owner)).status).toBe(409)
    })

    test('the dashboard rejects bad month counts', async () => {
      for (const months of ['0', '37', '-1', '1.5', 'abc', '9999']) {
        expect({ months, status: (await get(`/dashboard/compliance?months=${months}`, ctx.owner)).status }).toEqual({ months, status: 422 })
      }
      const res = await get('/dashboard/compliance?months=12', ctx.owner)
      expectStatus(res, 200)
      expect(res.body.months).toHaveLength(12)
      expect(res.body.breaches.length).toBeLessThanOrEqual(50)
    })

    test('an archived agreement refuses new results', async () => {
      const a = await agreementWithMeasures(['To archive'], true)
      expectStatus(await post(`/agreements/${a.agreementId}/archive`, { reason: 'adv' }, ctx.admin), 200)
      expect((await post(`/measures/${a.measureIds[0]}/results`, { ...monthPeriod(1), actualValue: 1 }, ctx.owner)).status).toBe(409)
    }, 60_000)
  })
})
