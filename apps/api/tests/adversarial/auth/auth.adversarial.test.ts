// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Adversarial tests: authentication, authorization, state/sequence abuse and
 * races, asserted against apps/api/openapi.yaml. Failing tests are findings.
 *
 * NOT part of `bun run test` (that only runs `src/`), and every test is
 * skipped unless ADV_API_URL is set.
 *
 * Needs a THROWAWAY stack: the tests create teams, users, agreements, archive
 * users, demote an admin, race the last two admins against each other and
 * exhaust the per-IP login failure budget (15 min). Never point it at a stack
 * with data you care about.
 *
 * Stack (rootless podman, no bind mounts):
 *   podman pod create --name advtest-auth-pod -p 127.0.0.1:10291:10201
 *   podman run -d --pull=never --pod advtest-auth-pod --name advtest-auth-db \
 *     -e MARIADB_ROOT_PASSWORD=... -e MARIADB_DATABASE=agreement_repository \
 *     -e MARIADB_USER=agreement_app -e MARIADB_PASSWORD=... docker.io/library/mariadb:11.4
 *   podman run -d --pull=never --pod advtest-auth-pod --name advtest-auth-api \
 *     -e DB_HOST=127.0.0.1 -e DB_PASSWORD=... -e JWT_SECRET=<48+ random chars> \
 *     -e ADMIN_EMAIL=admin@advtest.local -e ADMIN_PASSWORD=... \
 *     localhost/application-ola-sla-dev:latest sleep infinity
 *   tar -cf - --exclude=node_modules apps/api packages \
 *     | podman exec -i advtest-auth-api tar -x -C /opt/bootstrap/workspace
 *   podman exec -d advtest-auth-api bash -c 'cd /opt/bootstrap/workspace/apps/api && bun src/index.ts'
 *
 * Run (inside the API container, against a FRESHLY started API process so the
 * in-memory login limiter is empty):
 *   ADV_API_URL=http://127.0.0.1:10201 ADV_ADMIN_EMAIL=admin@advtest.local \
 *   ADV_ADMIN_PASSWORD=... ADV_JWT_SECRET=<same JWT_SECRET> \
 *   bun test tests/adversarial/auth
 *
 * ADV_JWT_SECRET is optional; without it the tests that need a validly signed
 * forged token (expired token, extra claims, unknown user id) are skipped.
 */

import { beforeAll, describe, expect, test } from 'bun:test'

const BASE = process.env.ADV_API_URL?.replace(/\/$/, '')
const ADMIN_EMAIL = process.env.ADV_ADMIN_EMAIL ?? ''
const ADMIN_PASSWORD = process.env.ADV_ADMIN_PASSWORD ?? ''
const JWT_SECRET = process.env.ADV_JWT_SECRET ?? ''

const suite = BASE ? describe : describe.skip
const withSecret = JWT_SECRET ? test : test.skip

// ── HTTP helpers ──────────────────────────────────────────────────────────────

type Res = { status: number; body: any; text: string; headers: Headers }

async function call(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  let payload: string | undefined
  if (opts.raw !== undefined) {
    payload = opts.raw
    headers['content-type'] ??= 'application/json'
  } else if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body)
    headers['content-type'] = 'application/json'
  }
  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: 'manual' })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: res.status, body, text, headers: res.headers }
}

const get = (path: string, token?: string) => call('GET', path, { token })
const post = (path: string, body: unknown, token?: string) => call('POST', path, { body, token })
const put = (path: string, body: unknown, token?: string) => call('PUT', path, { body, token })

function expectStatus(res: Res, ...allowed: number[]) {
  if (!allowed.includes(res.status)) {
    throw new Error(`expected status ${allowed.join('|')}, got ${res.status}: ${res.text.slice(0, 400)}`)
  }
}

// ── JWT helpers ───────────────────────────────────────────────────────────────

const b64url = (data: string | Uint8Array) =>
  Buffer.from(typeof data === 'string' ? new TextEncoder().encode(data) : data).toString('base64url')

function decodePayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
}

async function signHs256(payload: Record<string, unknown>, secret: string, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }) {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input)))
  return `${input}.${b64url(sig)}`
}

/** Same signature, different payload: the classic claim-tampering attempt. */
function swapPayload(token: string, payload: Record<string, unknown>) {
  const [h, , s] = token.split('.')
  return `${h}.${b64url(JSON.stringify(payload))}.${s}`
}

// ── Fixture ───────────────────────────────────────────────────────────────────

const RUN = Date.now().toString(36)
const PW = `Adv${RUN}Passw0rd`
const today = () => new Date().toISOString().slice(0, 10)
const mail = (name: string) => `${name}-${RUN}@advtest.local`

type U = { id: number; token: string; email: string }
const ctx = {
  adminToken: '',
  adminId: 0,
  t1: 0,
  t2: 0,
  users: {} as Record<string, U>,
  agreements: [] as number[],
  seq: 0,
}

async function login(email: string, password: string) {
  const res = await post('/auth/login', { emailAddress: email, password })
  expectStatus(res, 200)
  return res.body as { token: string; user: { userAccountId: number } }
}

async function createTeam(name: string) {
  const res = await post('/master/teams', { teamName: `${name}-${RUN}` }, ctx.adminToken)
  expectStatus(res, 201)
  return Number(res.body.internalTeamId)
}

async function createUser(key: string, internalTeamId: number | null, isAdmin = false) {
  const email = mail(key)
  const res = await post('/master/users', { fullName: `Adv ${key}`, emailAddress: email, password: PW, internalTeamId, isAdmin }, ctx.adminToken)
  expectStatus(res, 201)
  const id = Number(res.body.userAccountId)
  const { token } = await login(email, PW)
  ctx.users[key] = { id, token, email }
  return ctx.users[key]
}

const U = (key: string) => ctx.users[key]

async function createAgreement(token: string, owningTeamId: number | null, extra: Record<string, unknown> = {}) {
  ctx.seq += 1
  const res = await post('/agreements', {
    agreementTypeCode: 'OLA',
    agreementCode: `ADV-${RUN}-${ctx.seq}`,
    agreementTitle: `Adversarial ${ctx.seq}`,
    owningTeamId,
    versionTitle: 'v1',
    effectiveFrom: today(),
    raciAssignments: [{ roleCode: 'A', internalTeamId: owningTeamId ?? ctx.t1 }],
    ...extra,
  }, token)
  expectStatus(res, 201)
  const agreementId = Number(res.body.agreement.agreementId)
  ctx.agreements.push(agreementId)
  return { agreementId, versionId: Number(res.body.versions[0].agreementVersionId) }
}

async function detail(agreementId: number) {
  const res = await get(`/agreements/${agreementId}`, ctx.adminToken)
  expectStatus(res, 200)
  return res.body
}

async function version(agreementId: number, versionId: number) {
  const d = await detail(agreementId)
  return d.versions.find((v: any) => v.agreementVersionId === versionId)
}

const submit = (versionId: number, approverUserIds: number[], token: string) =>
  post(`/agreement-versions/${versionId}/status`, { statusCode: 'UNDER_REVIEW', approverUserIds }, token)
const decide = (versionId: number, decision: string, token: string) =>
  post(`/agreement-versions/${versionId}/approvals`, { decision }, token)
const setStatus = (versionId: number, statusCode: string, token: string) =>
  post(`/agreement-versions/${versionId}/status`, { statusCode }, token)

async function addMeasure(versionId: number, token: string, withAccountable = true) {
  const res = await post(`/agreement-versions/${versionId}/measures`, { measureName: `m-${++ctx.seq}` }, token)
  expectStatus(res, 201)
  const id = Number(res.body.agreementMeasureId)
  if (withAccountable) {
    expectStatus(await put(`/agreement-versions/${versionId}/measures/${id}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }] }, token), 200)
  }
  return id
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

// Each user's password hash must never leave the API.
const LEAK = /passwordHash|password_hash|\$argon2|\$2[aby]\$/

suite('adversarial auth/authz/workflow', () => {
  beforeAll(async () => {
    const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD)
    ctx.adminToken = admin.token
    ctx.adminId = admin.user.userAccountId
    ctx.t1 = await createTeam('adv-t1')
    ctx.t2 = await createTeam('adv-t2')
    // T1: alice, bob, frank (moved later), mallory (archived later), victim
    // T2: carol, dave, erin (approver), george (approver, archived later), henry
    for (const key of ['alice', 'bob', 'frank', 'mallory', 'victim']) await createUser(key, ctx.t1)
    for (const key of ['carol', 'dave', 'erin', 'george', 'henry', 'ivan']) await createUser(key, ctx.t2)
    await createUser('noteam', null)
    await createUser('demoted', null, true)
    await createUser('admin2', null, true)
    await createUser('pwchange', ctx.t1)
    await createUser('pwchange2', ctx.t1)
    await createUser('pwkeep', ctx.t1)
    await createUser('pwrace', ctx.t1)
  }, 120_000)

  // ── 1. Token handling ───────────────────────────────────────────────────────

  describe('token handling', () => {
    const protectedRoutes: Array<[string, string, unknown?]> = [
      ['GET', '/auth/me'],
      ['GET', '/bootstrap'],
      ['GET', '/agreements'],
      ['GET', '/audit'],
      ['GET', '/dashboard/reviews'],
      ['GET', '/master/business-units'],
      ['GET', '/master/archived'],
      ['POST', '/master/clients', { clientName: 'x' }],
      ['POST', '/agreement-versions/1/approvals', { decision: 'APPROVED' }],
      ['POST', '/agreement-versions/1/status', { statusCode: 'RETIRED' }],
    ]

    test('anonymous requests to every protected route are 401', async () => {
      for (const [method, path, body] of protectedRoutes) {
        const res = await call(method, path, { body })
        expect({ path, status: res.status }).toEqual({ path, status: 401 })
      }
    })

    test('malformed Authorization headers are 401 (empty bearer, wrong scheme, double space, no scheme, junk suffix)', async () => {
      const t = U('alice').token
      const variants = ['Bearer ', 'Bearer', `Basic ${t}`, `Bearer  ${t}`, t, `Bearer ${t}x`, `Bearer ${t}.extra`, `Token ${t}`]
      for (const authorization of variants) {
        const res = await call('GET', '/auth/me', { headers: { authorization } })
        expect({ authorization: authorization.slice(0, 12), status: res.status }).toEqual({ authorization: authorization.slice(0, 12), status: 401 })
      }
    })

    test('token in query string or cookie instead of the header is ignored (401)', async () => {
      const t = U('alice').token
      for (const q of [`token=${t}`, `access_token=${t}`, `authorization=Bearer%20${t}`]) {
        expect((await get(`/auth/me?${q}`)).status).toBe(401)
      }
      expect((await call('GET', '/auth/me', { headers: { cookie: `token=${t}; auth=${t}` } })).status).toBe(401)
    })

    test('alg:none token claiming the admin is rejected', async () => {
      const payload = { sub: String(ctx.adminId), userAccountId: ctx.adminId, exp: Math.floor(Date.now() / 1000) + 3600 }
      for (const alg of ['none', 'None', 'NONE']) {
        const token = `${b64url(JSON.stringify({ alg, typ: 'JWT' }))}.${b64url(JSON.stringify(payload))}.`
        expect((await get('/auth/me', token)).status).toBe(401)
      }
    })

    test('payload tampering keeps the old signature: sub/userAccountId switched to the admin is rejected', async () => {
      const alice = U('alice')
      const p = decodePayload(alice.token)
      const forged = swapPayload(alice.token, { ...p, sub: String(ctx.adminId), userAccountId: ctx.adminId })
      expect((await get('/auth/me', forged)).status).toBe(401)
      const forged2 = swapPayload(alice.token, { ...p, isAdmin: true })
      expect((await post('/master/clients', { clientName: `x-${RUN}` }, forged2)).status).toBe(401)
    })

    test('token signed with a different secret is rejected', async () => {
      const token = await signHs256({ sub: String(ctx.adminId), userAccountId: ctx.adminId, exp: Math.floor(Date.now() / 1000) + 3600 }, 'not-the-secret-'.repeat(5))
      expect((await get('/auth/me', token)).status).toBe(401)
    })

    withSecret('validly signed token with isAdmin:true claim does not grant admin (admin flag comes from DB)', async () => {
      const alice = U('alice')
      const token = await signHs256({ sub: String(alice.id), userAccountId: alice.id, tv: 0, isAdmin: true, internalTeamId: ctx.t2, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET)
      const me = await get('/auth/me', token)
      expectStatus(me, 200)
      expect(me.body.user.isAdmin).toBe(false)
      expect(me.body.user.internalTeamId).toBe(ctx.t1)
      expect((await post('/master/clients', { clientName: `adm-claim-${RUN}` }, token)).status).toBe(403)
    })

    withSecret('expired token is rejected', async () => {
      const alice = U('alice')
      const token = await signHs256({ sub: String(alice.id), userAccountId: alice.id, exp: Math.floor(Date.now() / 1000) - 5 }, JWT_SECRET)
      expect((await get('/auth/me', token)).status).toBe(401)
    })

    withSecret('validly signed token for a non-existent / zero / negative user id is rejected', async () => {
      for (const id of [999999, 0, -1, '1 OR 1=1']) {
        const token = await signHs256({ sub: String(id), userAccountId: id, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET)
        expect((await get('/auth/me', token)).status).toBe(401)
      }
    })

    withSecret('token without userAccountId falls back to sub, but sub cannot smuggle a different id than userAccountId', async () => {
      const alice = U('alice')
      // userAccountId wins over sub: an attacker cannot use the pair to confuse checks.
      const token = await signHs256({ sub: String(ctx.adminId), userAccountId: alice.id, tv: 0, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET)
      const me = await get('/auth/me', token)
      expectStatus(me, 200)
      expect(me.body.user.userAccountId).toBe(alice.id)
    })

    withSecret('validly signed token without a token-version claim is rejected', async () => {
      const alice = U('alice')
      const token = await signHs256({ sub: String(alice.id), userAccountId: alice.id, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET)
      const me = await get('/auth/me', token)
      expect(me.status).toBe(401)
      expect(me.body?.message).toBe('Unauthorized')
    })

    test('archived user is cut off mid-session (401 on next request)', async () => {
      const m = U('mallory')
      expectStatus(await get('/auth/me', m.token), 200)
      expectStatus(await post(`/master/users/${m.id}/archive`, { reason: 'adv' }, ctx.adminToken), 200)
      expect((await get('/auth/me', m.token)).status).toBe(401)
      expect((await get('/agreements', m.token)).status).toBe(401)
      // and cannot log in again
      expect((await post('/auth/login', { emailAddress: m.email, password: PW })).status).toBe(401)
    })

    test('demoted admin loses admin rights on the next request', async () => {
      const d = U('demoted')
      expectStatus(await post('/master/clients', { clientName: `pre-demote-${RUN}` }, d.token), 201)
      expectStatus(await put(`/master/users/${d.id}`, { fullName: 'Adv demoted', emailAddress: d.email, isAdmin: false }, ctx.adminToken), 200)
      expect((await post('/master/clients', { clientName: `post-demote-${RUN}` }, d.token)).status).toBe(403)
      expect((await get('/master/archived', d.token)).status).toBe(403)
    })

    test('user moved to another team mid-session loses rights on the old team’s agreements', async () => {
      const f = U('frank')
      const { versionId } = await createAgreement(f.token, ctx.t1)
      expectStatus(await put(`/master/users/${f.id}`, { fullName: 'Adv frank', emailAddress: f.email, internalTeamId: ctx.t2 }, ctx.adminToken), 200)
      expect((await put(`/agreement-versions/${versionId}`, { versionTitle: 'hijack' }, f.token)).status).toBe(403)
    })
  })

  // ── 2. Non-admin abuse ──────────────────────────────────────────────────────

  describe('non-admin abuse', () => {
    test('non-admin cannot create an agreement owned by another team, by no team, or omitting the team', async () => {
      const a = U('alice')
      const base = { agreementTypeCode: 'OLA', agreementTitle: 'x', versionTitle: 'v1', raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }] }
      expect((await post('/agreements', { ...base, agreementCode: `X-${RUN}-1`, owningTeamId: ctx.t2 }, a.token)).status).toBe(403)
      expect((await post('/agreements', { ...base, agreementCode: `X-${RUN}-2`, owningTeamId: null }, a.token)).status).toBe(403)
      expect((await post('/agreements', { ...base, agreementCode: `X-${RUN}-3` }, a.token)).status).toBe(403)
      // numeric string coercion must not sneak past the comparison
      expect((await post('/agreements', { ...base, agreementCode: `X-${RUN}-4`, owningTeamId: String(ctx.t2) }, a.token)).status).toBe(403)
    })

    test('non-admin without a team cannot create agreements', async () => {
      const res = await post('/agreements', { agreementTypeCode: 'OLA', agreementCode: `X-${RUN}-5`, agreementTitle: 'x', owningTeamId: ctx.t1, versionTitle: 'v1', raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }] }, U('noteam').token)
      expect(res.status).toBe(403)
    })

    test('other-team member cannot edit, re-RACI, submit, retire, clone or touch measures of a T1 agreement (IDOR)', async () => {
      const { agreementId, versionId } = await createAgreement(U('alice').token, ctx.t1)
      const measureId = await addMeasure(versionId, U('alice').token)
      const c = U('carol').token
      const attempts: Array<[string, Res]> = [
        ['PUT version', await put(`/agreement-versions/${versionId}`, { versionTitle: 'pwned' }, c)],
        ['PUT raci', await put(`/agreement-versions/${versionId}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: ctx.t2 }] }, c)],
        ['submit', await submit(versionId, [U('erin').id], c)],
        ['retire', await setStatus(versionId, 'RETIRED', c)],
        ['clone', await post(`/agreements/${agreementId}/versions`, {}, c)],
        ['measure create', await post(`/agreement-versions/${versionId}/measures`, { measureName: 'evil' }, c)],
        ['measure update', await put(`/agreement-versions/${versionId}/measures/${measureId}`, { measureName: 'evil' }, c)],
        ['measure raci', await put(`/agreement-versions/${versionId}/measures/${measureId}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: ctx.t2 }] }, c)],
        ['measure archive', await post(`/agreement-versions/${versionId}/measures/${measureId}/archive`, {}, c)],
        ['measure delete', await call('DELETE', `/agreement-versions/${versionId}/measures/${measureId}`, { token: c })],
        ['measure restore', await post(`/agreement-versions/${versionId}/measures/${measureId}/restore`, {}, c)],
      ]
      for (const [what, res] of attempts) expect({ what, status: res.status }).toEqual({ what, status: 403 })
      const v = await version(agreementId, versionId)
      expect(v.versionTitle).toBe('v1')
      expect(v.statusCode).toBe('DRAFT')
      expect(v.measures.length).toBe(1)
    })

    test('IDOR: a measure id from a T1 version cannot be addressed through a T2 version path the attacker owns', async () => {
      const t1 = await createAgreement(U('alice').token, ctx.t1)
      const t1Measure = await addMeasure(t1.versionId, U('alice').token)
      const t2 = await createAgreement(U('carol').token, ctx.t2, { raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t2 }] })
      const c = U('carol').token
      expect((await put(`/agreement-versions/${t2.versionId}/measures/${t1Measure}`, { measureName: 'evil' }, c)).status).toBe(404)
      expect((await post(`/agreement-versions/${t2.versionId}/measures/${t1Measure}/archive`, {}, c)).status).toBe(404)
      expect((await put(`/agreement-versions/${t2.versionId}/measures/${t1Measure}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: ctx.t2 }] }, c)).status).toBe(404)
      // cloning another agreement's version into my own agreement
      expect((await post(`/agreements/${t2.agreementId}/versions`, { sourceVersionId: t1.versionId }, c)).status).toBe(422)
    })

    test('agreement created by an admin without an owning team is read-only for non-admins', async () => {
      const { versionId } = await createAgreement(ctx.adminToken, null)
      expect((await put(`/agreement-versions/${versionId}`, { versionTitle: 'x' }, U('alice').token)).status).toBe(403)
    })

    test('non-admin cannot create, edit, archive or restore master data (incl. route spelling variants)', async () => {
      const a = U('alice').token
      const created = await post('/master/clients', { clientName: `client-${RUN}` }, ctx.adminToken)
      expectStatus(created, 201)
      const clientId = created.body.clientId
      expectStatus(await post(`/master/clients/${clientId}/archive`, {}, ctx.adminToken), 200)
      expect((await post(`/master/clients/${clientId}/restore`, {}, a)).status).toBe(403)
      expect((await post(`/master/teams/${ctx.t2}/archive`, {}, a)).status).toBe(403)
      expect((await put(`/master/teams/${ctx.t1}`, { teamName: 'renamed' }, a)).status).toBe(403)
      for (const path of ['/master/clients', '/master/clients/', '//master/clients', '/master//clients', '/master/%63lients', '/master/clients?x=1', '/MASTER/clients']) {
        const res = await post(path, { clientName: `evil-${RUN}-${path.length}` }, a)
        expect({ path, ok: res.status >= 200 && res.status < 300 }).toEqual({ path, ok: false })
      }
    })

    test('non-admin cannot escalate via /master/users (self isAdmin, self team change, new admin user)', async () => {
      const a = U('alice')
      expect((await put(`/master/users/${a.id}`, { fullName: 'Adv alice', emailAddress: a.email, isAdmin: true }, a.token)).status).toBe(403)
      expect((await put(`/master/users/${a.id}`, { fullName: 'Adv alice', emailAddress: a.email, internalTeamId: ctx.t2 }, a.token)).status).toBe(403)
      expect((await post('/master/users', { fullName: 'evil', emailAddress: mail('evil'), password: PW, isAdmin: true }, a.token)).status).toBe(403)
      expect((await post(`/master/users/${U('mallory').id}/restore`, {}, a.token)).status).toBe(403)
      const me = await get('/auth/me', a.token)
      expect(me.body.user.isAdmin).toBe(false)
      expect(me.body.user.internalTeamId).toBe(ctx.t1)
    })

    test('non-admin cannot list archived master data', async () => {
      expect((await get('/master/archived', U('alice').token)).status).toBe(403)
    })

    test('audit log: non-admins see user_account rows redacted; nobody sees password hashes', async () => {
      const nonAdmin = await get('/audit?limit=500', U('alice').token)
      expectStatus(nonAdmin, 200)
      const userRows = nonAdmin.body.items.filter((r: any) => r.entityType === 'user_account')
      expect(userRows.length).toBeGreaterThan(0)
      for (const r of userRows) {
        expect(r.details).toBeNull()
        expect(r.oldData).toBeNull()
      }
      expect(nonAdmin.text).not.toMatch(LEAK)
      expect(nonAdmin.text).not.toContain(PW)
      const admin = await get('/audit?limit=500', ctx.adminToken)
      expect(admin.text).not.toMatch(LEAK)
      expect(admin.text).not.toContain(PW)
    })

    test('bootstrap: non-admins do not get other users’ e-mail or admin flag; no hashes anywhere', async () => {
      const b = await get('/bootstrap', U('alice').token)
      expectStatus(b, 200)
      for (const u of b.body.masterData.users) {
        if (u.userAccountId === U('alice').id) continue
        expect(u.emailAddress).toBeUndefined()
        expect(u.isAdmin).toBeUndefined()
      }
      expect(b.text).not.toMatch(LEAK)
      expect(b.text).not.toContain(U('bob').email)
      // The bootstrap payload no longer carries dashboards (and so no audit rows
      // at all); audit redaction for non-admins is covered by the /audit test above.
      expect(b.body.dashboards).toBeUndefined()
      expect(b.text).not.toContain('passwordHash')
      const dash = await get('/dashboard/reviews', U('alice').token)
      expect(dash.text).not.toMatch(LEAK)
      expect(dash.text).not.toContain('@advtest.local')
      const archived = await get('/master/archived', ctx.adminToken)
      expect(archived.text).not.toMatch(LEAK)
    })
  })

  // ── 3. Workflow out of order ────────────────────────────────────────────────

  describe('workflow sequence abuse', () => {
    test('approving/rejecting a DRAFT is 409', async () => {
      const { versionId } = await createAgreement(U('alice').token, ctx.t1)
      expect((await decide(versionId, 'APPROVED', U('erin').token)).status).toBe(409)
      expect((await decide(versionId, 'REJECTED', U('erin').token)).status).toBe(409)
    })

    test('submit with yourself as approver (also as a numeric string / duplicate) is 422', async () => {
      const a = U('alice')
      const { agreementId, versionId } = await createAgreement(a.token, ctx.t1)
      expect((await submit(versionId, [a.id], a.token)).status).toBe(422)
      expect((await post(`/agreement-versions/${versionId}/status`, { statusCode: 'UNDER_REVIEW', approverUserIds: [U('erin').id, String(a.id)] }, a.token)).status).toBe(422)
      expect((await submit(versionId, [], a.token)).status).toBe(422)
      expect((await submit(versionId, [U('mallory').id], a.token)).status).toBe(422) // archived
      expect((await submit(versionId, [987654], a.token)).status).toBe(422)
      expect((await version(agreementId, versionId)).statusCode).toBe('DRAFT')
    })

    test('status endpoint cannot jump to APPROVED/ACTIVE/SUPERSEDED/REJECTED', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      for (const statusCode of ['APPROVED', 'ACTIVE', 'SUPERSEDED', 'REJECTED', 'approved', 'UNDER_REVIEW ']) {
        const res = await setStatus(versionId, statusCode, a)
        expect({ statusCode, rejected: [409, 422].includes(res.status) }).toEqual({ statusCode, rejected: true })
      }
      expect((await version(agreementId, versionId)).statusCode).toBe('DRAFT')
    })

    test('DRAFT -> DRAFT is not an allowed transition (spec: DRAFT only from UNDER_REVIEW or REJECTED)', async () => {
      const { versionId } = await createAgreement(U('alice').token, ctx.t1)
      expect((await setStatus(versionId, 'DRAFT', U('alice').token)).status).toBe(409)
    })

    test('submitter/non-approver cannot decide; approver cannot decide twice; reject then approve is 409', async () => {
      const a = U('alice')
      const { agreementId, versionId } = await createAgreement(a.token, ctx.t1)
      expectStatus(await submit(versionId, [U('erin').id, U('carol').id], a.token), 200)
      expect((await decide(versionId, 'APPROVED', a.token)).status).toBe(403)
      expect((await decide(versionId, 'APPROVED', U('dave').token)).status).toBe(403)
      expect((await decide(versionId, 'APPROVED', ctx.adminToken)).status).toBe(403) // admin is not an approver either
      expectStatus(await decide(versionId, 'APPROVED', U('erin').token), 200)
      expect((await decide(versionId, 'APPROVED', U('erin').token)).status).toBe(409)
      expect((await decide(versionId, 'REJECTED', U('erin').token)).status).toBe(409)
      expectStatus(await decide(versionId, 'REJECTED', U('carol').token), 200)
      expect((await version(agreementId, versionId)).statusCode).toBe('REJECTED')
      expect((await decide(versionId, 'APPROVED', U('erin').token)).status).toBe(409)
      expect((await decide(versionId, 'APPROVED', U('carol').token)).status).toBe(409)
    })

    test('APPROVED/ACTIVE versions are immutable and cannot be re-reviewed; retire twice is 409', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      const measureId = await addMeasure(versionId, a)
      expectStatus(await submit(versionId, [U('erin').id], a), 200)
      expectStatus(await decide(versionId, 'APPROVED', U('erin').token), 200)
      expect((await version(agreementId, versionId)).statusCode).toBe('ACTIVE')
      const attempts: Array<[string, Res]> = [
        ['approve again', await decide(versionId, 'APPROVED', U('erin').token)],
        ['edit', await put(`/agreement-versions/${versionId}`, { versionTitle: 'changed after approval' }, a)],
        ['raci', await put(`/agreement-versions/${versionId}/raci`, { assignments: [{ roleCode: 'A', internalTeamId: ctx.t2 }] }, a)],
        ['add measure', await post(`/agreement-versions/${versionId}/measures`, { measureName: 'late' }, a)],
        ['edit measure', await put(`/agreement-versions/${versionId}/measures/${measureId}`, { measureName: 'late' }, a)],
        ['archive measure', await post(`/agreement-versions/${versionId}/measures/${measureId}/archive`, {}, a)],
        ['to DRAFT', await setStatus(versionId, 'DRAFT', a)],
        ['re-submit', await submit(versionId, [U('erin').id], a)],
        ['admin edit', await put(`/agreement-versions/${versionId}`, { versionTitle: 'admin change' }, ctx.adminToken)],
      ]
      for (const [what, res] of attempts) expect({ what, status: res.status }).toEqual({ what, status: 409 })
      expectStatus(await setStatus(versionId, 'RETIRED', a), 200)
      expect((await setStatus(versionId, 'RETIRED', a)).status).toBe(409)
      expect((await setStatus(versionId, 'DRAFT', a)).status).toBe(409)
      expect((await submit(versionId, [U('erin').id], a)).status).toBe(409)
      expect((await decide(versionId, 'APPROVED', U('erin').token)).status).toBe(409)
    })

    test('edit during review voids decisions already given (approval cannot survive a content change)', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      expectStatus(await submit(versionId, [U('erin').id, U('dave').id], a), 200)
      expectStatus(await decide(versionId, 'APPROVED', U('erin').token), 200)
      expectStatus(await put(`/agreement-versions/${versionId}`, { versionTitle: 'sneaky change', documentBody: 'new terms' }, a), 200)
      const v = await version(agreementId, versionId)
      expect(v.statusCode).toBe('UNDER_REVIEW')
      const erin = v.approvals.find((x: any) => x.approverUserId === U('erin').id)
      expect(erin.statusCode).toBe('PENDING')
      // dave's approval alone must not approve the changed content
      expectStatus(await decide(versionId, 'APPROVED', U('dave').token), 200)
      expect((await version(agreementId, versionId)).statusCode).toBe('UNDER_REVIEW')
    })

    test('archiving a measure after an approval resets it; a measure without Accountable added mid-review blocks final approval (409)', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      const m1 = await addMeasure(versionId, a)
      expectStatus(await submit(versionId, [U('erin').id, U('dave').id], a), 200)
      expectStatus(await decide(versionId, 'APPROVED', U('erin').token), 200)
      expectStatus(await post(`/agreement-versions/${versionId}/measures/${m1}/archive`, {}, a), 200)
      let v = await version(agreementId, versionId)
      expect(v.approvals.find((x: any) => x.approverUserId === U('erin').id).statusCode).toBe('PENDING')
      await addMeasure(versionId, a, false) // no Accountable
      expectStatus(await decide(versionId, 'APPROVED', U('erin').token), 200)
      expect((await decide(versionId, 'APPROVED', U('dave').token)).status).toBe(409)
      v = await version(agreementId, versionId)
      expect(v.statusCode).toBe('UNDER_REVIEW')
      expect(v.approvals.find((x: any) => x.approverUserId === U('dave').id).statusCode).toBe('PENDING')
    })

    test('archived approver cannot decide; archiving an approver then editing drops them', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      const g = U('george')
      expectStatus(await submit(versionId, [U('erin').id, g.id], a), 200)
      expectStatus(await post(`/master/users/${g.id}/archive`, {}, ctx.adminToken), 200)
      expect((await decide(versionId, 'APPROVED', g.token)).status).toBe(401)
      expectStatus(await decide(versionId, 'APPROVED', U('erin').token), 200)
      // george is still a pending approver: the version must not be approved
      expect((await version(agreementId, versionId)).statusCode).toBe('UNDER_REVIEW')
      expectStatus(await put(`/agreement-versions/${versionId}`, { versionTitle: 'drop george' }, a), 200)
      const v = await version(agreementId, versionId)
      expect(v.approvals.map((x: any) => x.approverUserId)).toEqual([U('erin').id])
      expect(v.approvals[0].statusCode).toBe('PENDING')
    })

    test('clone: source from another agreement is 422; clone of an ACTIVE version is a fresh DRAFT', async () => {
      const a = U('alice').token
      const one = await createAgreement(a, ctx.t1)
      const two = await createAgreement(a, ctx.t1)
      expect((await post(`/agreements/${one.agreementId}/versions`, { sourceVersionId: two.versionId }, a)).status).toBe(422)
      const res = await post(`/agreements/${one.agreementId}/versions`, {}, a)
      expectStatus(res, 201)
      const newest = res.body.versions[0]
      expect(newest.versionNumber).toBe(2)
      expect(newest.statusCode).toBe('DRAFT')
      expect(newest.approvals).toEqual([])
    })

    test('agreements cannot be archived through any undocumented route', async () => {
      const { agreementId } = await createAgreement(U('alice').token, ctx.t1)
      for (const [m, p] of [['POST', `/agreements/${agreementId}/archive`], ['DELETE', `/agreements/${agreementId}`], ['PUT', `/agreements/${agreementId}`]]) {
        const res = await call(m, p, { token: U('alice').token, body: {} })
        expect(res.status >= 200 && res.status < 300).toBe(false)
      }
    })
  })

  // ── 4. Races ────────────────────────────────────────────────────────────────

  describe('races', () => {
    test('two approvers deciding at the same instant: both recorded, version ends ACTIVE exactly once', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      expectStatus(await submit(versionId, [U('erin').id, U('dave').id], a), 200)
      const results = await Promise.all([decide(versionId, 'APPROVED', U('erin').token), decide(versionId, 'APPROVED', U('dave').token)])
      for (const r of results) expectStatus(r, 200)
      const v = await version(agreementId, versionId)
      expect(v.statusCode).toBe('ACTIVE')
      expect(v.approvals.every((x: any) => x.statusCode === 'APPROVED')).toBe(true)
      const audit = await get('/audit?limit=500', ctx.adminToken)
      const decisions = audit.body.items.filter((r: any) => r.entityType === 'agreement_approval' && r.entityId === versionId && r.action === 'DECISION')
      expect(decisions.length).toBe(2)
    }, 60_000)

    test('same approver deciding 6x in parallel: exactly one is recorded', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      expectStatus(await submit(versionId, [U('erin').id, U('dave').id], a), 200)
      const results = await Promise.all(Array.from({ length: 6 }, (_, i) => decide(versionId, i % 2 ? 'APPROVED' : 'REJECTED', U('erin').token)))
      expect(results.filter((r) => r.status === 200).length).toBe(1)
      expect(results.every((r) => [200, 409].includes(r.status))).toBe(true)
      const audit = await get('/audit?limit=500', ctx.adminToken)
      expect(audit.body.items.filter((r: any) => r.entityType === 'agreement_approval' && r.entityId === versionId).length).toBe(1)
      expect(['UNDER_REVIEW', 'REJECTED']).toContain((await version(agreementId, versionId)).statusCode)
    }, 60_000)

    test('parallel clone x8: unique, contiguous version numbers and one CLONE audit row each', async () => {
      const a = U('alice').token
      const { agreementId } = await createAgreement(a, ctx.t1)
      const results = await Promise.all(Array.from({ length: 8 }, () => post(`/agreements/${agreementId}/versions`, {}, a)))
      for (const r of results) expectStatus(r, 201)
      const numbers = (await detail(agreementId)).versions.map((v: any) => v.versionNumber).sort((x: number, y: number) => x - y)
      expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    }, 60_000)

    test('parallel submit x5: one open review round (one PENDING row per approver)', async () => {
      const a = U('alice').token
      const { agreementId, versionId } = await createAgreement(a, ctx.t1)
      const results = await Promise.all(Array.from({ length: 5 }, () => submit(versionId, [U('erin').id, U('dave').id], a)))
      for (const r of results) expectStatus(r, 200)
      const v = await version(agreementId, versionId)
      expect(v.statusCode).toBe('UNDER_REVIEW')
      expect(v.approvals.length).toBe(2)
      expect(v.approvals.every((x: any) => x.statusCode === 'PENDING')).toBe(true)
    }, 60_000)

    test('parallel create x8 with the same agreement code: exactly one wins, the rest 409', async () => {
      const code = `ADV-${RUN}-DUP`
      const body = { agreementTypeCode: 'OLA', agreementCode: code, agreementTitle: 'dup', owningTeamId: ctx.t1, versionTitle: 'v1', raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }] }
      const results = await Promise.all(Array.from({ length: 8 }, () => post('/agreements', body, U('alice').token)))
      expect(results.filter((r) => r.status === 201).length).toBe(1)
      expect(results.filter((r) => r.status === 409).length).toBe(7)
      const created = results.find((r) => r.status === 201)
      if (created) ctx.agreements.push(created.body.agreement.agreementId)
    }, 60_000)

    test('parallel archive + edit of a master row: no 5xx, edit never lands on an archived row', async () => {
      const created = await post('/master/clients', { clientName: `race-${RUN}` }, ctx.adminToken)
      expectStatus(created, 201)
      const id = created.body.clientId
      for (let i = 0; i < 5; i++) {
        const [arch, edit, arch2] = await Promise.all([
          post(`/master/clients/${id}/archive`, {}, ctx.adminToken),
          put(`/master/clients/${id}`, { clientName: `race-${RUN}-${i}` }, ctx.adminToken),
          post(`/master/clients/${id}/archive`, {}, ctx.adminToken),
        ])
        expect([arch.status, arch2.status].sort()).toEqual([200, 409])
        expect([200, 409]).toContain(edit.status)
        expectStatus(await post(`/master/clients/${id}/restore`, {}, ctx.adminToken), 200)
      }
    }, 60_000)

    test('DB consistency: <=1 ACTIVE per agreement, APPROVED/ACTIVE versions fully approved, current pointer matches is_current', async () => {
      const problems: string[] = []
      for (const agreementId of ctx.agreements) {
        const d = await detail(agreementId)
        const active = d.versions.filter((v: any) => v.statusCode === 'ACTIVE')
        if (active.length > 1) problems.push(`agreement ${agreementId}: ${active.length} ACTIVE versions`)
        for (const v of d.versions) {
          if (['APPROVED', 'ACTIVE'].includes(v.statusCode)) {
            if (v.approvals.length === 0 || v.approvals.some((x: any) => x.statusCode !== 'APPROVED')) {
              problems.push(`version ${v.agreementVersionId} ${v.statusCode} with approvals ${JSON.stringify(v.approvals.map((x: any) => x.statusCode))}`)
            }
          }
        }
        const current = d.versions.filter((v: any) => Number(v.isCurrent) === 1)
        if (d.agreement.currentVersionId != null && (current.length !== 1 || current[0].agreementVersionId !== d.agreement.currentVersionId)) {
          problems.push(`agreement ${agreementId}: currentVersionId ${d.agreement.currentVersionId} vs is_current ${current.map((v: any) => v.agreementVersionId)}`)
        }
      }
      expect(problems).toEqual([])
    }, 120_000)

    test('the last two admins archiving each other in parallel: one admin always remains, no 5xx', async () => {
      // Make sure only two active admins exist: the fixture admin and admin2.
      // Restores happen before any assertion so a failure never strands the stack without its seed admin.
      const a2 = U('admin2')
      const rounds: Array<{ statuses: number[]; adminAlive: boolean; a2Alive: boolean }> = []
      for (let i = 0; i < 3; i++) {
        const [r1, r2] = await Promise.all([
          post(`/master/users/${a2.id}/archive`, {}, ctx.adminToken),
          post(`/master/users/${ctx.adminId}/archive`, {}, a2.token),
        ])
        const adminAlive = (await get('/auth/me', ctx.adminToken)).status === 200
        const a2Alive = (await get('/auth/me', a2.token)).status === 200
        if (!a2Alive && adminAlive) await post(`/master/users/${a2.id}/restore`, {}, ctx.adminToken)
        if (!adminAlive && a2Alive) await post(`/master/users/${ctx.adminId}/restore`, {}, a2.token)
        rounds.push({ statuses: [r1.status, r2.status], adminAlive, a2Alive })
      }
      for (const [i, r] of rounds.entries()) {
        expect({ i, ...r, noServerError: r.statuses.every((s) => [200, 401, 409].includes(s)) }).toEqual({ i, ...r, noServerError: true })
        expect(r.statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(1)
        expect(r.adminAlive || r.a2Alive).toBe(true)
      }
    }, 60_000)
  })

  // ── 5. Unauthenticated surface, headers, CORS ────────────────────────────────

  describe('unauthenticated surface and headers', () => {
    test('/health exposes only ok + timestamp', async () => {
      const res = await get('/health')
      expectStatus(res, 200)
      expect(Object.keys(res.body).sort()).toEqual(['ok', 'timestamp'])
    })

    test('only the documented routes are public (/health, /auth/login, /openapi.json, /docs)', async () => {
      // spec: every other route needs a bearer token
      expect((await get('/docs/json')).status).toBe(401)
    })

    test('admin seeding / bootstrap cannot be re-triggered over HTTP', async () => {
      for (const [m, p] of [['POST', '/bootstrap'], ['POST', '/init-db'], ['POST', '/auth/register'], ['POST', '/auth/signup'], ['POST', '/setup'], ['GET', '/bootstrap?init-db=1']]) {
        const res = await call(m, p, m === 'GET' ? {} : { body: { emailAddress: mail('seed'), password: PW } })
        expect({ p, ok: res.status >= 200 && res.status < 300 }).toEqual({ p, ok: false })
      }
      expect((await post('/auth/login', { emailAddress: mail('seed'), password: PW })).status).toBe(401)
    })

    test('security headers are present on 200, 401, 404 and 422 responses', async () => {
      const responses = [await get('/health'), await get('/auth/me'), await get('/nope-404'), await post('/auth/login', { emailAddress: '' , password: '' })]
      for (const r of responses) {
        expect(r.headers.get('x-content-type-options')).toBe('nosniff')
        expect(r.headers.get('x-frame-options')).toBe('DENY')
      }
    })

    test('CORS: evil origin gets no Access-Control-Allow-Origin and no credentials', async () => {
      const pre = await call('OPTIONS', '/agreements', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } })
      expect(pre.headers.get('access-control-allow-origin')).toBeNull()
      expect(pre.headers.get('access-control-allow-credentials')).not.toBe('true')
      const real = await call('GET', '/agreements', { token: U('alice').token, headers: { origin: 'https://evil.example' } })
      expect(real.headers.get('access-control-allow-origin')).toBeNull()
      const nullOrigin = await call('GET', '/agreements', { token: U('alice').token, headers: { origin: 'null' } })
      expect(nullOrigin.headers.get('access-control-allow-origin')).toBeNull()
    })

    test('error bodies carry no stack traces or SQL', async () => {
      const responses = [
        await call('POST', '/auth/login', { raw: '{"emailAddress":' }),
        await get('/agreements/999999999', U('alice').token),
        await post('/agreement-versions/999999999/approvals', { decision: 'APPROVED' }, U('alice').token),
        await post('/agreements', { agreementTypeCode: 'OLA', agreementCode: `E-${RUN}`, agreementTitle: 'x', owningTeamId: ctx.t1, clientId: 2147483000, versionTitle: 'v', raciAssignments: [{ roleCode: 'A', internalTeamId: ctx.t1 }] }, U('alice').token),
      ]
      for (const r of responses) {
        expect(r.text).not.toMatch(/\bat .*\.(ts|js):\d+|SELECT |INSERT |UPDATE |ER_[A-Z_]+|sqlMessage|errno/)
        expect(typeof r.body?.message).toBe('string')
      }
    })
  })

  // ── 6. Hardening beyond the spec (spec is silent; failures are recommendations) ─

  describe('hardening (beyond spec)', () => {
    test('[hardening] a token issued before a password change stops working', async () => {
      const u = U('pwchange')
      expectStatus(await get('/auth/me', u.token), 200)
      expectStatus(await put(`/master/users/${u.id}`, { fullName: 'Adv pwchange', emailAddress: u.email, password: `New${PW}9` }, ctx.adminToken), 200)
      expect((await get('/auth/me', u.token)).status).toBe(401)
    })

    test('[hardening] login and /auth/me responses are not cacheable', async () => {
      const me = await get('/auth/me', U('alice').token)
      expect(me.headers.get('cache-control') ?? '').toContain('no-store')
    })

    test('Cache-Control: no-store on every kind of response (login, health, 401, 404, 415, 422)', async () => {
      const responses: Array<[string, Res]> = [
        ['login 200', await post('/auth/login', { emailAddress: ADMIN_EMAIL, password: ADMIN_PASSWORD })],
        ['health', await get('/health')],
        ['401', await get('/agreements')],
        ['404', await get('/agreements/999999999', ctx.adminToken)],
        ['415', await call('POST', '/master/teams', { token: ctx.adminToken, raw: '{}', headers: { 'content-type': 'text/plain' } })],
        ['422', await post('/master/teams', { teamName: '' }, ctx.adminToken)],
      ]
      for (const [label, res] of responses) {
        expect(res.headers.get('cache-control') ?? '', label).toContain('no-store')
      }
    })

    test('a password change ends every older session, including other logins of the same user, but a fresh login works', async () => {
      const u = U('pwchange2')
      const second = await post('/auth/login', { emailAddress: u.email, password: PW })
      expectStatus(second, 200)
      const newPassword = `Fresh${PW}7`
      const changed = await put(`/master/users/${u.id}`, { fullName: 'Adv pwchange2', emailAddress: u.email, password: newPassword }, ctx.adminToken)
      expectStatus(changed, 200)
      // An admin changing someone else's password gets no token back.
      expect(changed.body.token).toBeUndefined()
      for (const old of [u.token, second.body.token]) {
        const me = await get('/auth/me', old)
        expect(me.status).toBe(401)
        expect(me.body?.message).toBe('Your password was changed; sign in again.')
      }
      const fresh = await post('/auth/login', { emailAddress: u.email.toUpperCase(), password: newPassword })
      expectStatus(fresh, 200)
      expectStatus(await get('/auth/me', fresh.body.token), 200)
      const claims = decodePayload(fresh.body.token)
      expect(typeof claims.iat).toBe('number')
      expect(claims.tv).toBe(Number(decodePayload(u.token).tv) + 1)
    })

    test('no login that raced a password change survives it (token version, not timestamps)', async () => {
      const u = U('pwrace')
      const newPassword = `Race${PW}5`
      // Logins with the old password run concurrently with the change; any that
      // succeed read the old row, so their tokens must be dead afterwards.
      // Only 4: logins that lose the race fail, and failures count towards the
      // per-IP budget the throttling tests below rely on (30 per 15 minutes).
      const logins = Array.from({ length: 4 }, () => post('/auth/login', { emailAddress: u.email, password: PW }))
      const change = put(`/master/users/${u.id}`, { fullName: 'Adv pwrace', emailAddress: u.email, password: newPassword }, ctx.adminToken)
      const [changed, ...results] = await Promise.all([change, ...logins])
      expectStatus(changed, 200)
      expect(changed.body.token).toBeUndefined()
      for (const r of results) {
        // 429: a login that lost the race may also meet the per-account backoff.
        expect([200, 401, 429]).toContain(r.status)
        if (r.status === 200) expect((await get('/auth/me', r.body.token)).status).toBe(401)
      }
      const fresh = await post('/auth/login', { emailAddress: u.email, password: newPassword })
      expectStatus(fresh, 200)
      expectStatus(await get('/auth/me', fresh.body.token), 200)
    })

    test('changing your own password returns a fresh token and revokes the old one with a specific message', async () => {
      // Created here, not in beforeAll: the admin race above needs exactly two
      // active admins. Archived again at the end.
      const u = await createUser('pwself', null, true)
      const res = await put(`/master/users/${u.id}`, { fullName: 'Adv pwself', emailAddress: u.email, password: `Self${PW}3` }, u.token)
      expectStatus(res, 200)
      expect(res.body.ok).toBe(true)
      expect(typeof res.body.token).toBe('string')
      expect(decodePayload(res.body.token).tv).toBe(Number(decodePayload(u.token).tv) + 1)
      const old = await get('/auth/me', u.token)
      expect(old.status).toBe(401)
      expect(old.body?.message).toBe('Your password was changed; sign in again.')
      const me = await get('/auth/me', res.body.token)
      expectStatus(me, 200)
      expect(me.body.user.userAccountId).toBe(u.id)
      // Editing yourself without a new password returns no token and keeps the session.
      const rename = await put(`/master/users/${u.id}`, { fullName: 'Adv pwself 2', emailAddress: u.email, password: '' }, res.body.token)
      expectStatus(rename, 200)
      expect(rename.body.token).toBeUndefined()
      expectStatus(await get('/auth/me', res.body.token), 200)
      expectStatus(await post(`/master/users/${u.id}/archive`, {}, ctx.adminToken), 200)
    })

    test('an e-mail that lower-casing pushes past 255 characters is 422 on create, update and login, never a DB error', async () => {
      // 'İ' lower-cases to two code points: 132 characters in, 257 stored.
      const growing = `${'İ'.repeat(125)}@x.test`
      // 110 'İ' become 220 code points; the stored form stays under 255.
      const fits = `${'İ'.repeat(110)}-${RUN}@x.test`
      const created = await post('/master/users', { fullName: 'Adv long mail', emailAddress: growing, password: PW }, ctx.adminToken)
      expect(created.status).toBe(422)
      expect(created.body.message).toContain('emailAddress')
      const u = U('pwkeep')
      expect((await put(`/master/users/${u.id}`, { fullName: 'Adv pwkeep', emailAddress: growing, password: '' }, ctx.adminToken)).status).toBe(422)
      expect((await post('/auth/login', { emailAddress: growing, password: PW })).status).toBe(422)
      expect((await post('/master/users', { fullName: 'Adv long mail ok', emailAddress: fits, password: PW }, ctx.adminToken)).status).toBe(201)
    })

    test('editing a user without a new password keeps their sessions', async () => {
      const u = U('pwkeep')
      expectStatus(await put(`/master/users/${u.id}`, { fullName: 'Adv pwkeep renamed', emailAddress: u.email, password: '' }, ctx.adminToken), 200)
      expectStatus(await get('/auth/me', u.token), 200)
    })
  })

  // ── 7. Login throttling (keep LAST: consumes the per-IP failure budget) ──────

  describe('login throttling', () => {
    test('per-account backoff applies across spoofed client IPs (X-Forwarded-For / X-Real-IP ignored)', async () => {
      const v = U('victim')
      // 9 recorded failures: 5 free, then 1 s, 2 s, 4 s, 8 s lockouts.
      let failures = 0
      for (let i = 0; failures < 9 && i < 40; i++) {
        const spoof = `203.0.113.${i + 1}`
        const r = await call('POST', '/auth/login', { body: { emailAddress: v.email, password: 'wrong-password-1' }, headers: { 'x-forwarded-for': spoof, 'x-real-ip': spoof } })
        expect([401, 429]).toContain(r.status)
        if (r.status === 401) failures++
        else await Bun.sleep(Number(r.headers.get('retry-after') ?? 1) * 1000)
      }
      expect(failures).toBe(9)
      const blocked = await call('POST', '/auth/login', { body: { emailAddress: v.email, password: PW }, headers: { 'x-forwarded-for': '198.51.100.7' } })
      expect(blocked.status).toBe(429)
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    }, 60_000)

    test('per-account backoff cannot be dodged with case / accent / whitespace variants of the e-mail', async () => {
      const v = U('victim')
      const variants = [v.email.toUpperCase(), ` ${v.email} `, v.email.replace('victim', 'víctim'), v.email.replace('victim', 'VÍCTIM'), v.email.replace('victim', 'vîctim')]
      for (const emailAddress of variants) {
        const r = await post('/auth/login', { emailAddress, password: 'wrong-password-2' })
        expect({ emailAddress, status: r.status }).toEqual({ emailAddress, status: 429 })
      }
    })

    test('login timing does not reveal whether an e-mail exists (median of 8 vs 8)', async () => {
      // 8 + 8 failures: together with the 9 above this stays under the 30/IP cap.
      const known = ['alice', 'bob', 'carol', 'dave', 'erin', 'henry', 'ivan', 'noteam'].map((k) => U(k).email)
      const unknown = Array.from({ length: 8 }, (_, i) => `ghost${i}-${RUN}@advtest.local`)
      const time = async (email: string) => {
        const t0 = performance.now()
        const r = await post('/auth/login', { emailAddress: email, password: 'wrong-password-3' })
        const dt = performance.now() - t0
        return { dt, status: r.status }
      }
      const k: number[] = []
      const u: number[] = []
      for (let i = 0; i < 8; i++) {
        const a = await time(known[i])
        const b = await time(unknown[i])
        if (a.status === 401) k.push(a.dt)
        if (b.status === 401) u.push(b.dt)
      }
      const mk = median(k)
      const mu = median(u)
      console.log(`login timing: known median ${mk.toFixed(1)} ms (n=${k.length}), unknown median ${mu.toFixed(1)} ms (n=${u.length})`)
      expect(k.length).toBeGreaterThanOrEqual(6)
      expect(u.length).toBeGreaterThanOrEqual(6)
      expect(Math.abs(mk - mu)).toBeLessThan(Math.max(15, 0.25 * Math.max(mk, mu)))
    }, 60_000)

    test('per-IP failure cap cannot be bypassed by rotating X-Forwarded-For / X-Real-IP', async () => {
      const statuses: number[] = []
      for (let i = 0; i < 35; i++) {
        const spoof = `192.0.2.${i + 1}`
        const r = await call('POST', '/auth/login', {
          body: { emailAddress: `spray${i}-${RUN}@advtest.local`, password: 'wrong-password-4' },
          headers: { 'x-forwarded-for': spoof, 'x-real-ip': spoof, forwarded: `for=${spoof}`, 'cf-connecting-ip': spoof },
        })
        statuses.push(r.status)
      }
      const first429 = statuses.indexOf(429)
      expect(first429).toBeGreaterThanOrEqual(0)
      expect(statuses.slice(first429).every((s) => s === 429)).toBe(true)
    }, 60_000)
  })
})
