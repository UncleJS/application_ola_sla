// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { BaseApp } from '../http/app'
import { requireUser } from '../auth/guard'
import { queryRows } from '../db/pool'
import { getBootstrapPayload } from '../domain/readModels'

/** Agreements listed on the dashboard (the full list is GET /agreements). */
const RECENT_AGREEMENTS_LIMIT = 8

export const bootstrapRoutes = (app: BaseApp) =>
  app
  .get('/bootstrap', ({ authUser }) => getBootstrapPayload(requireUser(authUser)))
  // ── Dashboard ─────────────────────────────────────────────────────────────
  .get('/dashboard/reviews', async () => {
    const [dueReviews, pendingApprovals, missingAccountable, recentlySuperseded, countRows, recentAgreements] = await Promise.all([
      queryRows('SELECT * FROM vw_due_reviews ORDER BY review_due_date ASC'),
      queryRows('SELECT * FROM vw_pending_approvals ORDER BY agreement_approval_id DESC'),
      queryRows('SELECT * FROM vw_versions_missing_accountable ORDER BY agreement_version_id DESC'),
      // Archived agreements are hidden from the dashboard (the view itself keeps them for history).
      queryRows(
        `SELECT vh.* FROM vw_version_history vh
           INNER JOIN agreement a ON a.agreement_id = vh.agreement_id AND a.archived_at_UTC IS NULL
          WHERE vh.status_code = 'SUPERSEDED' ORDER BY vh.updated_at_UTC DESC LIMIT 20`,
      ),
      queryRows('SELECT COUNT(*) AS agreement_count FROM vw_current_agreements'),
      queryRows(`SELECT * FROM vw_current_agreements ORDER BY updated_at_UTC DESC LIMIT ${RECENT_AGREEMENTS_LIMIT}`),
    ])
    const agreementCount = Number(countRows[0]?.agreement_count ?? 0)
    return { dueReviews, pendingApprovals, missingAccountable, recentlySuperseded, agreementCount, recentAgreements }
  })
