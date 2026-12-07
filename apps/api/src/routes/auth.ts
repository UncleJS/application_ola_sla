// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { and, eq, isNull } from 'drizzle-orm'
import { userAccount } from '@application-ola-sla/db'
import { errorBody, type BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import type { ResultSetHeader } from 'mysql2'
import { writeAudit } from '../audit'
import { DUMMY_PASSWORD_HASH, hashPassword, loginGuard } from '../auth/login'
import { signSessionToken } from '../auth/jwt'
import { db, withTransaction } from '../db/pool'
import { Email, Password } from '../http/schemas'
import { HttpError } from '../lib/errors'
import { emailThrottleKey, normalizeEmail } from '../lib/text'
import { assertPasswordPolicy } from '../lib/validation'

export const authRoutes = (app: BaseApp) =>
  app
  .post(
    '/auth/login',
    async ({ body, jwt, set, request, server }) => {
      const ip = server?.requestIP(request)?.address ?? 'unknown'
      // Backoff key folds case and accents; the lookup uses the stored form
      // (trimmed, NFC, lower-case, compared byte for byte).
      const account = emailThrottleKey(body.emailAddress)
      const gate = loginGuard.check(ip, account)
      if (!gate.allowed || !gate.attempt) {
        set.status = 429
        set.headers['retry-after'] = String(gate.retryAfterSeconds)
        return errorBody('Too many login attempts. Try again later.')
      }
      // The attempt is reserved until settled; release it if anything throws.
      const attempt = gate.attempt
      let user: typeof userAccount.$inferSelect | undefined
      try {
        ;[user] = await db
          .select()
          .from(userAccount)
          .where(and(eq(userAccount.emailAddress, normalizeEmail(body.emailAddress)), isNull(userAccount.archivedAt)))
          .limit(1)

        // Always run one hash verification, even for unknown accounts.
        const valid = await Bun.password.verify(body.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH)
        if (!user || !valid) {
          attempt.fail()
          set.status = 401
          return errorBody('Invalid credentials')
        }
        attempt.succeed()
      } finally {
        attempt.release()
      }

      // token_version comes from the same row read as the hash, so a password
      // change committed after this SELECT always revokes this token.
      const token = await signSessionToken(jwt, user)

      return {
        token,
        user: {
          userAccountId: user.userAccountId,
          fullName: user.fullName,
          emailAddress: user.emailAddress,
          isAdmin: user.isAdmin === 1,
          internalTeamId: user.internalTeamId,
        },
      }
    },
    {
      body: t.Object({
        emailAddress: Email,
        password: Password,
      }),
    },
  )
  .get('/auth/me', ({ authUser }) => ({ user: requireUser(authUser) }))
  // ── Self-service password change ──────────────────────────────────────────
  // Needs the current password. Wrong guesses count against the same per-IP
  // and per-account budget as login, so this is no side door for guessing.
  // Bumping token_version logs out every other session; the caller gets a
  // fresh token so this session stays signed in.
  .post(
    '/auth/change-password',
    async ({ body, authUser, jwt, set, request, server }) => {
      const actor = requireUser(authUser)
      // Validate the new password first: cheap, and it never spends a rate-limit slot.
      if (body.newPassword === body.currentPassword) {
        throw new HttpError(422, 'The new password must be different from the current password.')
      }
      assertPasswordPolicy(body.newPassword)
      const ip = server?.requestIP(request)?.address ?? 'unknown'
      const gate = loginGuard.check(ip, emailThrottleKey(actor.emailAddress))
      if (!gate.allowed || !gate.attempt) {
        set.status = 429
        set.headers['retry-after'] = String(gate.retryAfterSeconds)
        return errorBody('Too many password attempts. Try again later.')
      }
      const attempt = gate.attempt
      let tokenVersion: number
      try {
        const [row] = await db
          .select({ passwordHash: userAccount.passwordHash, tokenVersion: userAccount.tokenVersion })
          .from(userAccount)
          .where(and(eq(userAccount.userAccountId, actor.userAccountId), isNull(userAccount.archivedAt)))
          .limit(1)
        if (!row) throw new HttpError(401, 'Account not found.')
        // 422, not 401: a 401 would end the caller's session in the web app.
        if (!(await Bun.password.verify(body.currentPassword, row.passwordHash))) {
          attempt.fail()
          throw new HttpError(422, 'The current password is incorrect.')
        }
        attempt.succeed()
        tokenVersion = Number(row.tokenVersion)
      } finally {
        attempt.release()
      }

      const passwordHash = await hashPassword(body.newPassword)

      await withTransaction(async ({ conn, tx }) => {
        // Only if nothing changed since the check above (no lock is held while hashing).
        const [result] = await conn.execute<ResultSetHeader>(
          `UPDATE user_account
              SET password_hash = ?, token_version = token_version + 1,
                  password_changed_UTC = UTC_TIMESTAMP(3), updated_at_UTC = UTC_TIMESTAMP()
            WHERE user_account_id = ? AND token_version = ? AND archived_at_UTC IS NULL`,
          [passwordHash, actor.userAccountId, tokenVersion],
        )
        if (result.affectedRows !== 1) {
          throw new HttpError(409, 'Your password or session changed meanwhile. Sign in again and retry.')
        }
        await writeAudit(tx, 'user_account', actor.userAccountId, 'UPDATE', actor.userAccountId, null, { passwordChanged: true, selfService: true })
      })

      return { ok: true, token: await signSessionToken(jwt, { userAccountId: actor.userAccountId, tokenVersion: tokenVersion + 1 }) }
    },
    {
      body: t.Object({
        currentPassword: Password,
        newPassword: Password,
      }),
    },
  )
