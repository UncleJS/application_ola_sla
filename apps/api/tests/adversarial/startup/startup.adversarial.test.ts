// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Adversarial startup tests: data written through the API must never stop the
 * API from starting again (the migration and seed steps run on every start).
 *
 * Skipped unless ADV_API_URL and ADV_API_RESTART_CMD are set. The restart
 * command runs in a shell inside the test's container and must restart the
 * API process (the test then waits for /health). Run it in a THROWAWAY stack:
 *
 *   ADV_API_URL=http://127.0.0.1:10201 ADV_ADMIN_EMAIL=... ADV_ADMIN_PASSWORD=... \
 *   ADV_API_RESTART_CMD='<command that restarts bun src/index.ts>' \
 *   bun test tests/adversarial/startup
 */

import { beforeAll, describe, expect, test } from 'bun:test'

const API = process.env.ADV_API_URL?.replace(/\/$/, '') ?? ''
const ADMIN_EMAIL = process.env.ADV_ADMIN_EMAIL ?? ''
const ADMIN_PASSWORD = process.env.ADV_ADMIN_PASSWORD ?? ''
const RESTART = process.env.ADV_API_RESTART_CMD ?? ''
const RUN = Date.now().toString(36)

const suite = API && RESTART ? describe : describe.skip

async function call(method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  const text = await res.text()
  let json: any = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: res.status, json, text }
}

async function restartApi() {
  const proc = Bun.spawnSync(['bash', '-c', RESTART])
  expect(proc.exitCode, `restart command failed: ${proc.stderr.toString()}`).toBe(0)
  // Wait for the old process to go away and the new one to answer.
  await Bun.sleep(1500)
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    try {
      const r = await call('GET', '/health')
      if (r.status === 200) return
    } catch {
      // not listening yet
    }
    await Bun.sleep(500)
  }
  throw new Error('the API did not come back after a restart (startup failed?)')
}

async function adminToken() {
  const r = await call('POST', '/auth/login', { emailAddress: ADMIN_EMAIL, password: ADMIN_PASSWORD })
  expect(r.status, r.text).toBe(200)
  return r.json.token as string
}

suite('startup survives hostile stored data', () => {
  let token = ''
  beforeAll(async () => {
    token = await adminToken()
  })

  test('a client with a 255-character name (multi-byte too) does not stop the next start, and gets a fitting default BU', async () => {
    const ascii = await call('POST', '/master/clients', { clientName: `L${RUN}-`.padEnd(255, 'x') }, token)
    expect(ascii.status, ascii.text).toBe(201)
    const wide = await call('POST', '/master/clients', { clientName: `W${RUN}-`.padEnd(255, 'é') }, token)
    expect(wide.status, wide.text).toBe(201)
    const emoji = await call('POST', '/master/clients', { clientName: `E${RUN}-${'\u{1F600}'.repeat(245)}` }, token)
    expect(emoji.status, emoji.text).toBe(201)

    await restartApi()

    token = await adminToken()
    const units = await call('GET', '/master/business-units', undefined, token)
    expect(units.status, units.text).toBe(200)
    const list: any[] = Array.isArray(units.json) ? units.json : (units.json?.items ?? [])
    for (const client of [ascii.json, wide.json, emoji.json]) {
      const bu = list.find((row) => row.clientId === client.clientId)
      expect(bu, `default BU for client ${client.clientId}`).toBeDefined()
      expect(Array.from(bu.buName as string).length).toBeLessThanOrEqual(200)
      expect(bu.buName).toEndWith(' - Default BU')
    }
  }, 180_000)

  test('a mixed-case e-mail written before a restart still logs in afterwards', async () => {
    const email = `Mixed.Case-${RUN}@Adv.Example`
    const password = `Adv${RUN}Passw0rd`
    const created = await call('POST', '/master/users', { fullName: 'Adv mixed', emailAddress: email, password }, token)
    expect(created.status, created.text).toBe(201)

    await restartApi()

    const r = await call('POST', '/auth/login', { emailAddress: ` ${email.toUpperCase()} `, password })
    expect(r.status, r.text).toBe(200)
    expect(r.json.user.emailAddress).toBe(email.toLowerCase())
  }, 180_000)
})
