// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { and, eq, isNull } from 'drizzle-orm'
import { userAccount } from '@application-ola-sla/db'
import { errorBody, type BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { DUMMY_PASSWORD_HASH, loginGuard } from '../auth/login'
import { JWT_EXPIRES_IN_SECONDS } from '../config/env'
import { db } from '../db/pool'

export const authRoutes = (app: BaseApp) =>
  app
  .post(
    '/auth/login',
    async ({ body, jwt, set, request, server }) => {
      const ip = server?.requestIP(request)?.address ?? 'unknown'
      const account = body.emailAddress.trim().toLowerCase()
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
          .where(and(eq(userAccount.emailAddress, body.emailAddress.trim()), isNull(userAccount.archivedAt)))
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

      const token = await jwt.sign({
        sub: String(user.userAccountId),
        userAccountId: user.userAccountId,
        // Standard JWT expiry claim — verified automatically on every request.
        exp: Math.floor(Date.now() / 1000) + JWT_EXPIRES_IN_SECONDS,
      })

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
        emailAddress: t.String({ minLength: 1, maxLength: 255 }),
        password: t.String({ minLength: 1, maxLength: 1024 }),
      }),
    },
  )
  .get('/auth/me', ({ authUser }) => ({ user: requireUser(authUser) }))
