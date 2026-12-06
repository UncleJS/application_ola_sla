// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { eq } from 'drizzle-orm'
import { userAccount } from '@application-ola-sla/db'
import { db } from '../db/pool'
import { HttpError } from '../lib/errors'

export type AuthUser = {
  userAccountId: number
  fullName: string
  emailAddress: string
  isAdmin: boolean
  internalTeamId: number | null
}

/**
 * Resolve the caller from the bearer token. The token only identifies the
 * user; name, admin flag and team always come from the database, so archiving
 * or demoting a user takes effect on their next request.
 */
export async function loadAuthUser(
  authHeader: string | null | undefined,
  jwtPlugin: { verify: (token?: string) => Promise<false | Record<string, unknown>> },
): Promise<AuthUser | null> {
  if (!authHeader?.startsWith('Bearer ')) return null
  const payload = await jwtPlugin.verify(authHeader.slice('Bearer '.length))
  if (!payload || typeof payload !== 'object') return null
  const userAccountId = Number(payload.userAccountId ?? payload.sub)
  if (!Number.isInteger(userAccountId) || userAccountId < 1) return null

  const [row] = await db
    .select({
      userAccountId: userAccount.userAccountId,
      fullName: userAccount.fullName,
      emailAddress: userAccount.emailAddress,
      isAdmin: userAccount.isAdmin,
      internalTeamId: userAccount.internalTeamId,
      archivedAt: userAccount.archivedAt,
      tokenVersion: userAccount.tokenVersion,
    })
    .from(userAccount)
    .where(eq(userAccount.userAccountId, userAccountId))
    .limit(1)
  if (!row || row.archivedAt !== null) return null
  const version = checkTokenVersion(payload, row.tokenVersion)
  if (version === 'invalid') return null
  if (version === 'revoked') throw new HttpError(401, TOKEN_REVOKED_MESSAGE)

  return {
    userAccountId: row.userAccountId,
    fullName: row.fullName,
    emailAddress: row.emailAddress,
    isAdmin: Number(row.isAdmin) === 1,
    internalTeamId: row.internalTeamId,
  }
}

/** 401 message for a token that a password change has revoked. */
export const TOKEN_REVOKED_MESSAGE = 'Your password was changed; sign in again.'

/**
 * Compare the token's version claim (`tv`) with the user's token_version.
 * Every password change increments the version in the same transaction as the
 * new hash, so all tokens issued before it stop working, however the login
 * and the change interleave (no clock involved).
 * - 'ok': exact match.
 * - 'revoked': a valid version that is no longer current.
 * - 'invalid': no usable claim (e.g. a token from before this claim existed).
 */
export function checkTokenVersion(payload: Record<string, unknown>, currentVersion: number): 'ok' | 'revoked' | 'invalid' {
  const claimed = payload.tv
  if (typeof claimed !== 'number' || !Number.isInteger(claimed) || claimed < 0) return 'invalid'
  return claimed === Number(currentVersion) ? 'ok' : 'revoked'
}

/**
 * Routes reachable without a token (matched on the registered route pattern).
 * The docs page renders the hand-written spec from /openapi.json, so the
 * spec Elysia infers at /docs/json is not needed and stays behind auth.
 */
export const PUBLIC_ROUTES = new Set(['/health', '/auth/login', '/openapi.json', '/docs'])
/** Read routes that still require an administrator. */
export const ADMIN_READ_ROUTES = new Set(['/master/archived'])

export function requireAdminFor(route: string, method: string) {
  if (ADMIN_READ_ROUTES.has(route)) return true
  return (route === '/master' || route.startsWith('/master/')) && method !== 'GET'
}

/** Throw 401 unless authenticated (narrows the type for handlers). */
export function requireUser(authUser: AuthUser | null): AuthUser {
  if (!authUser) throw new HttpError(401, 'Unauthorized')
  return authUser
}
