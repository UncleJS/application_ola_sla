// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { swagger } from '@elysiajs/swagger'
import { cors } from '@elysiajs/cors'
import { Elysia } from 'elysia'
import { jwtPlugin } from '../auth/jwt'
import { PUBLIC_ROUTES, loadAuthUser, requireAdminFor, type AuthUser } from '../auth/guard'
import { ALLOWED_ORIGINS } from '../config/env'
import { HttpError, resolveError } from '../lib/errors'
import { utcLogStamp } from '../lib/util'

// ── App ───────────────────────────────────────────────────────────────────────

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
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
    .onError({ as: 'global' }, ({ code, error, set, request, path }) => {
      const resolved = resolveError(error, code)
      if (resolved.internal) {
        console.error(`${utcLogStamp()} ${request.method} ${path} -> 500`, error)
      }
      set.status = resolved.status
      const message = code === 'VALIDATION' ? (validationSummary(error) ?? resolved.message) : resolved.message
      // `message` is the primary field; `error` is kept for older clients.
      return { message, error: message }
    })
    .onRequest(({ set }) => {
      Object.assign(set.headers, SECURITY_HEADERS)
    })
    .use(cors({ origin: ALLOWED_ORIGINS, credentials: false }))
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
