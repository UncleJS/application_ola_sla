// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { swagger } from '@elysiajs/swagger'
import { cors } from '@elysiajs/cors'
import { Elysia } from 'elysia'
import { jwtPlugin } from '../auth/jwt'
import { PUBLIC_ROUTES, loadAuthUser, requireAdminFor, type AuthUser } from '../auth/guard'
import { ALLOWED_ORIGINS } from '../config/env'
import { HttpError, dbErrorTag, resolveError } from '../lib/errors'
import { jsonValueProblem, MAX_JSON_DEPTH } from '../lib/text'
import { utcLogStamp } from '../lib/util'
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_REQUEST_BYTES } from '../domain/attachments'
import { MAX_REQUEST_BODY_BYTES } from './schemas'

// ── App ───────────────────────────────────────────────────────────────────────

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  // API responses carry user data and tokens: never store them in any cache.
  'cache-control': 'no-store',
}

/** Requests whose route handler phase has begun (after validation). */
const handlerStarted = new WeakSet<Request>()

const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH'])

/** The one route that takes a multipart file upload instead of JSON. */
const UPLOAD_PATH = /^\/agreement-versions\/[^/]+\/attachments\/?$/

/** True when a request is a POST to the attachment upload route. */
export function isUploadRequest(request: Request): boolean {
  if (request.method !== 'POST') return false
  try {
    return UPLOAD_PATH.test(new URL(request.url).pathname)
  } catch {
    return false
  }
}

/**
 * Read and throw away whatever is left of a request body, without keeping it.
 * Answering before the body has arrived leaves it on the wire, and some
 * clients (Bun's fetch among them) then reuse that connection and stall, so
 * every error response drains first. Bun's maxRequestBodySize bounds what is read.
 */
export async function discardBody(request: Request): Promise<void> {
  if (!request.body || request.bodyUsed) return
  try {
    const reader = request.body.getReader()
    while (!(await reader.read()).done) {
      // discard
    }
  } catch {
    // The client went away or the server cap cut the body off: nothing left to drain.
  }
}

/**
 * Reject a request body before it is read: 413 when the declared length is
 * over MAX_REQUEST_BODY_BYTES, 415 when a POST/PUT/PATCH carries a body that
 * is not JSON. An empty body is fine with any (or no) content type.
 * The attachment upload route is the exception: multipart/form-data up to
 * ATTACHMENT_MAX_REQUEST_BYTES, and the length must be declared (411), so the
 * limit is known before anything is read.
 * A JSON body must declare its length too (411): Bun's own cap is set for
 * uploads, so a chunked JSON body would otherwise get past the JSON limit.
 * Returns null when the request may go on.
 */
export function requestBodyProblem(request: Request): HttpError | null {
  const declared = request.headers.get('content-length')
  const length = declared === null ? null : Number(declared)
  if (isUploadRequest(request)) {
    if (length === null || !Number.isFinite(length)) {
      return new HttpError(411, 'Uploads must declare their Content-Length.')
    }
    if (length > ATTACHMENT_MAX_REQUEST_BYTES) {
      return new HttpError(413, `The upload is too large (at most ${ATTACHMENT_MAX_BYTES / (1024 * 1024)} MiB per file).`)
    }
    return null
  }
  if (length !== null && Number.isFinite(length) && length > MAX_REQUEST_BODY_BYTES) {
    return new HttpError(413, `The request body is too large (limit ${MAX_REQUEST_BODY_BYTES} bytes).`)
  }
  if (!METHODS_WITH_BODY.has(request.method)) return null
  const hasBody = (length !== null && length > 0) || request.headers.has('transfer-encoding')
  if (!hasBody) return null
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (mediaType !== 'application/json') {
    return new HttpError(415, 'The request body must be JSON (Content-Type: application/json).')
  }
  if (length === null || !Number.isFinite(length)) {
    return new HttpError(411, 'Request bodies must declare their Content-Length.')
  }
  return null
}

/** Best-effort, SQL-free summary of an Elysia validation error. */
function validationSummary(error: unknown): string | null {
  try {
    const first = (error as { all?: Array<{ path?: string; summary?: string; message?: string }> }).all?.[0]
    if (!first) return null
    const field = first.path ? first.path.replace(/^\//, '').replace(/\//g, '.') : 'request'
    return `${field}: ${first.summary ?? first.message ?? 'invalid value'}`
  } catch {
    return null
  }
}

/** Error response body: `message`, mirrored in `error` for older clients. */
export function errorBody(message: string) {
  return { message, error: message }
}

export function createApp() {
  return new Elysia()
    // Registered first and globally, so it covers every route and plugin below.
    .onError({ as: 'global' }, async ({ code, error, set, request, path }) => {
      // An error before the body was read (411/413, 401, an upload refused
      // early) leaves it unread: drain it so the connection stays usable.
      await discardBody(request)
      const resolved = resolveError(error, code, { duringRequestParsing: !handlerStarted.has(request) })
      if (resolved.fromDb) {
        // Mapped DB errors (1366, 1406, 1062, 503s, ...) get a client-facing
        // answer but are still logged: method, path and errno/code only, never
        // the request body or the SQL. Unavailability (5xx) is an error, the
        // rest a warning.
        const line = `${utcLogStamp()} ${request.method} ${path} -> ${resolved.status} (db: ${dbErrorTag(error)})`
        if (resolved.status >= 500) console.error(line)
        else console.warn(line)
      } else if (resolved.internal || resolved.status >= 500) {
        console.error(`${utcLogStamp()} ${request.method} ${path} -> ${resolved.status}`, error)
      }
      set.status = resolved.status
      if (resolved.retryAfterSeconds) set.headers['retry-after'] = String(resolved.retryAfterSeconds)
      const message = code === 'VALIDATION' ? (validationSummary(error) ?? resolved.message) : resolved.message
      // `message` is the primary field; `error` is kept for older clients.
      return { message, error: message }
    })
    // CORS before any other request hook: request hooks run in registration
    // order, so the CORS headers are already set when the body check below
    // (413/415) or anything later throws, and the browser can read the error.
    .use(cors({ origin: ALLOWED_ORIGINS, credentials: false }))
    .onRequest(({ set, request }) => {
      Object.assign(set.headers, SECURITY_HEADERS)
      const problem = requestBodyProblem(request)
      if (problem) throw problem
    })
    // Before validation: refuse hostile nesting (which would overflow the
    // validator's recursion) and unpaired surrogates anywhere in the body or
    // query (MariaDB cannot store them; the SQL text would not even parse).
    .onTransform({ as: 'global' }, ({ body, query }) => {
      for (const value of [body, query]) {
        const problem = jsonValueProblem(value)
        if (problem === 'tooDeep') throw new HttpError(400, `The request body is nested too deeply (limit ${MAX_JSON_DEPTH} levels).`)
        if (problem === 'loneSurrogate') throw new HttpError(422, 'The request contains text that is not valid Unicode (an unpaired UTF-16 surrogate).')
      }
    })
    // Marks the end of parse/transform/validation for this request: from here
    // on a stack overflow is a bug (500), not a hostile body (400).
    .onBeforeHandle({ as: 'global' }, ({ request }) => {
      handlerStarted.add(request)
    })
    .use(jwtPlugin)
    .use(
      swagger({
        path: '/docs',
        // Render the hand-written spec (openapi.yaml, served at /openapi.json)
        // instead of the routes Elysia infers.
        scalarConfig: { spec: { url: '/openapi.json' } },
        documentation: {
          info: {
            title: 'Agreement Management Repository API',
            version: '0.3.0',
            description: 'Spec-first governance API for SLA and OLA agreements.',
          },
        },
      }),
    )
    // Authentication + admin guard run in the transform phase, before body
    // validation, and match on the registered route pattern (not the raw path).
    .derive(async ({ headers, jwt, route, path, request }) => {
      const pattern = route || path
      if (PUBLIC_ROUTES.has(pattern)) {
        return { authUser: null as AuthUser | null }
      }
      const authUser = await loadAuthUser(headers.authorization, jwt)
      if (!authUser) throw new HttpError(401, 'Unauthorized')
      if (requireAdminFor(pattern, request.method) && !authUser.isAdmin) {
        throw new HttpError(403, 'Admin privileges are required for this operation.')
      }
      return { authUser: authUser as AuthUser | null }
    })
}

export type BaseApp = ReturnType<typeof createApp>
