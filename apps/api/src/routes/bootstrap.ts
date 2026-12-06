// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { queryRows } from '../db/pool'
import { getBootstrapPayload } from '../domain/readModels'

export const bootstrapRoutes = (app: BaseApp) =>
  app
  .get('/bootstrap', ({ authUser }) => getBootstrapPayload(requireUser(authUser)))
  // ── Dashboard ─────────────────────────────────────────────────────────────
  .get('/dashboard/reviews', async () => {
    const [dueReviews, pendingApprovals, missingAccountable, recentlySuperseded] = await Promise.all([
      queryRows('SELECT * FROM vw_due_reviews ORDER BY review_due_date ASC'),
      queryRows('SELECT * FROM vw_pending_approvals ORDER BY agreement_approval_id DESC'),
      queryRows('SELECT * FROM vw_versions_missing_accountable ORDER BY agreement_version_id DESC'),
      queryRows("SELECT * FROM vw_version_history WHERE status_code = 'SUPERSEDED' ORDER BY updated_at_UTC DESC LIMIT 20"),
    ])
    return { dueReviews, pendingApprovals, missingAccountable, recentlySuperseded }
  })
