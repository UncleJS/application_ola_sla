// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { desc, eq } from 'drizzle-orm'
import { auditLog, userAccount } from '@application-ola-sla/db'
import { redactAuditForViewer } from '../audit'
import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { db } from '../db/pool'
import { Pagination } from '../http/schemas'
import { parseIntParam } from '../lib/validation'

// ── Audit log ─────────────────────────────────────────────────────────────────

export const auditRoutes = (app: BaseApp) =>
  app
  .get(
    '/audit',
    async ({ query, authUser }) => {
      const viewer = requireUser(authUser)
      const limit = parseIntParam(query.limit, 200, 1, 500, 'limit')
      const offset = parseIntParam(query.offset, 0, 0, 1_000_000, 'offset')
      const rows = await db
        .select({
          auditLogId: auditLog.auditLogId,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          action: auditLog.actionType,
          details: auditLog.newData,
          oldData: auditLog.oldData,
          changedByUserId: auditLog.changedByUserId,
          changedByName: userAccount.fullName,
          changedAt: auditLog.changedAt,
        })
        .from(auditLog)
        .leftJoin(userAccount, eq(auditLog.changedByUserId, userAccount.userAccountId))
        .orderBy(desc(auditLog.auditLogId))
        .limit(limit)
        .offset(offset)
      return { items: redactAuditForViewer(rows, viewer), limit, offset }
    },
    { query: Pagination },
  )
