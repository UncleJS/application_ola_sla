// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { describe, expect, spyOn, test } from 'bun:test'

// app.ts loads config/env, which refuses to start without a strong JWT secret.
process.env.JWT_SECRET ??= 'unit-test-secret-0123456789abcdefghijklmnopqrstuvwxyz'
const { createApp, discardBody, requestBodyProblem } = await import('./app')
const { MAX_REQUEST_BODY_BYTES } = await import('./schemas')
const { ALLOWED_ORIGINS } = await import('../config/env')

function req(method: string, headers: Record<string, string>) {
  return new Request('http://localhost/x', { method, headers })
}

describe('requestBodyProblem', () => {
  test('413 when the declared length is over the limit, for any method', () => {
    expect(requestBodyProblem(req('POST', { 'content-length': String(MAX_REQUEST_BODY_BYTES + 1), 'content-type': 'application/json' }))?.statusCode).toBe(413)
    expect(requestBodyProblem(req('DELETE', { 'content-length': String(MAX_REQUEST_BODY_BYTES + 1) }))?.statusCode).toBe(413)
    expect(requestBodyProblem(req('POST', { 'content-length': String(MAX_REQUEST_BODY_BYTES), 'content-type': 'application/json' }))).toBeNull()
  })
  test('415 when a POST/PUT/PATCH body is not JSON', () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', '']) {
      const headers: Record<string, string> = { 'content-length': '5' }
      if (type) headers['content-type'] = type
      for (const method of ['POST', 'PUT', 'PATCH']) {
        expect(requestBodyProblem(req(method, headers))?.statusCode).toBe(415)
      }
    }
    expect(requestBodyProblem(req('POST', { 'transfer-encoding': 'chunked', 'content-type': 'text/plain' }))?.statusCode).toBe(415)
  })
  test('411 for a chunked JSON body, so the JSON limit cannot be bypassed', () => {
    expect(requestBodyProblem(req('PUT', { 'transfer-encoding': 'chunked', 'content-type': 'application/json' }))?.statusCode).toBe(411)
    expect(requestBodyProblem(req('PUT', { 'content-length': 'abc', 'content-type': 'application/json', 'transfer-encoding': 'chunked' }))?.statusCode).toBe(411)
  })
  test('accepts JSON (any case, with parameters), empty bodies and GET', () => {
    expect(requestBodyProblem(req('POST', { 'content-length': '2', 'content-type': 'Application/JSON; charset=utf-8' }))).toBeNull()
    expect(requestBodyProblem(req('POST', { 'content-length': '0', 'content-type': 'text/plain' }))).toBeNull()
    expect(requestBodyProblem(req('POST', {}))).toBeNull()
    expect(requestBodyProblem(req('GET', { 'content-type': 'text/plain' }))).toBeNull()
  })
  test('the upload route takes multipart up to the attachment limit and needs a length', async () => {
    const { ATTACHMENT_MAX_REQUEST_BYTES } = await import('../domain/attachments')
    const upload = (headers: Record<string, string>, path = '/agreement-versions/7/attachments', method = 'POST') =>
      new Request(`http://localhost${path}`, { method, headers })
    const multipart = 'multipart/form-data; boundary=x'
    expect(requestBodyProblem(upload({ 'content-length': String(ATTACHMENT_MAX_REQUEST_BYTES), 'content-type': multipart }))).toBeNull()
    expect(requestBodyProblem(upload({ 'content-length': String(ATTACHMENT_MAX_REQUEST_BYTES + 1), 'content-type': multipart }))?.statusCode).toBe(413)
    expect(requestBodyProblem(upload({ 'transfer-encoding': 'chunked', 'content-type': multipart }))?.statusCode).toBe(411)
    // Only that path and method: elsewhere the JSON rules still apply.
    expect(requestBodyProblem(upload({ 'content-length': '5', 'content-type': multipart }, '/agreement-versions/7/attachments/x'))?.statusCode).toBe(415)
    expect(requestBodyProblem(upload({ 'content-length': '5', 'content-type': multipart }, '/agreement-versions/7/attachments', 'PUT'))?.statusCode).toBe(415)
    expect(requestBodyProblem(upload({ 'content-length': String(MAX_REQUEST_BODY_BYTES + 1), 'content-type': multipart }, '/attachments/1/archive'))?.statusCode).toBe(413)
  })
})

describe('discardBody', () => {
  test('reads an unread body to the end and leaves used or empty bodies alone', async () => {
    const request = new Request('http://localhost/x', { method: 'POST', body: 'x'.repeat(100_000) })
    await discardBody(request)
    expect(request.bodyUsed).toBe(true)
    await discardBody(request)
    await discardBody(new Request('http://localhost/x'))
  })
})

describe('createApp', () => {
  const app = createApp().post('/echo', ({ body }) => ({ ok: true, body }))

  test('every response carries Cache-Control: no-store, errors included', async () => {
    const ok = await app.handle(new Request('http://localhost/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }))
    expect(ok.headers.get('cache-control')).toBe('no-store')
    const missing = await app.handle(new Request('http://localhost/nope'))
    expect(missing.headers.get('cache-control')).toBe('no-store')
  })

  test('a text/plain body is 415 with the error envelope', async () => {
    // app.handle gets no Content-Length from new Request(); a real client always sends one.
    const res = await app.handle(new Request('http://localhost/echo', { method: 'POST', headers: { 'content-type': 'text/plain', 'content-length': '7' }, body: '{"a":1}' }))
    expect(res.status).toBe(415)
    const body = (await res.json()) as { message: string; error: string }
    expect(body.message).toContain('JSON')
    expect(body.error).toBe(body.message)
  })

  test('deep nesting is 400 and a lone surrogate is 422', async () => {
    const deep = '['.repeat(40) + ']'.repeat(40)
    const res = await app.handle(new Request('http://localhost/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: deep }))
    expect(res.status).toBe(400)
    const lone = await app.handle(new Request('http://localhost/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":"\\ud800"}' }))
    expect(lone.status).toBe(422)
  })
})

describe('createApp: CORS on error responses', () => {
  // Public route patterns, so the requests reach the handler without a token.
  const app = createApp()
    .post('/auth/login', ({ body }) => ({ ok: true, body }))
    .get('/private', () => ({ ok: true }))
    .get('/health', () => {
      throw Object.assign(new Error("Data too long for column 'secret_col' at row 1"), { errno: 1406, code: 'ER_DATA_TOO_LONG', sql: 'INSERT INTO secret_table' })
    })
    .get('/openapi.json', () => {
      throw new RangeError('Maximum call stack size exceeded')
    })
  const allowed = ALLOWED_ORIGINS[0]
  const send = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    app.handle(new Request(`http://localhost${path}`, init))

  test('413 and 415 carry the CORS headers for an allowed origin', async () => {
    const tooBig = await send('/auth/login', { method: 'POST', headers: { origin: allowed, 'content-type': 'application/json', 'content-length': String(MAX_REQUEST_BODY_BYTES + 1) }, body: '{}' })
    expect(tooBig.status).toBe(413)
    expect(tooBig.headers.get('access-control-allow-origin')).toBe(allowed)
    const plain = await send('/auth/login', { method: 'POST', headers: { origin: allowed, 'content-type': 'text/plain', 'content-length': '2' }, body: '{}' })
    expect(plain.status).toBe(415)
    expect(plain.headers.get('access-control-allow-origin')).toBe(allowed)
    expect(plain.headers.get('cache-control')).toBe('no-store')
  })

  test('400, 401, 404, 422 and 500 carry them too', async () => {
    const responses = [
      await send('/auth/login', { method: 'POST', headers: { origin: allowed, 'content-type': 'application/json' }, body: '['.repeat(40) + ']'.repeat(40) }),
      await send('/private', { headers: { origin: allowed } }),
      await send('/no-such-route', { headers: { origin: allowed } }),
      await send('/health', { headers: { origin: allowed } }),
      await send('/openapi.json', { headers: { origin: allowed } }),
    ]
    expect(responses.map((r) => r.status)).toEqual([400, 401, 404, 422, 500])
    for (const res of responses) expect(res.headers.get('access-control-allow-origin')).toBe(allowed)
  })

  test('a foreign origin gets no allow-origin header, on errors either', async () => {
    const plain = await send('/auth/login', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'text/plain', 'content-length': '2' }, body: '{}' })
    expect(plain.status).toBe(415)
    expect(plain.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('a mapped DB error is logged at warn level with method, path and errno, never the SQL or message', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const res = await send('/health')
      expect(res.status).toBe(422)
      const lines = warn.mock.calls.map((call) => call.map(String).join(' '))
      const line = lines.find((l) => l.includes('GET /health'))
      expect(line).toBeDefined()
      expect(line).toContain('-> 422')
      expect(line).toContain('1406')
      expect(line).not.toContain('secret')
      expect(line).not.toContain('INSERT')
    } finally {
      warn.mockRestore()
    }
  })

  test('a stack overflow inside a handler is an internal 500, not a 400', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const res = await send('/openapi.json')
      expect(res.status).toBe(500)
      const body = (await res.json()) as { message: string }
      expect(body.message).toBe('An unexpected error occurred.')
      expect(error).toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })
})
