// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// Composition root: build the app, register every route module, run the
// database migrations, then start reconciliation and the HTTP listener.

import { API_PORT } from './config/env'
import { initializeDatabaseOnce } from './db/migrate'
import { pool } from './db/pool'
import { reconcileActiveVersions } from './domain/reconcile'
import { createApp } from './http/app'
import { MAX_REQUEST_BODY_BYTES } from './http/schemas'
import { ATTACHMENT_MAX_REQUEST_BYTES } from './domain/attachments'
import { utcLogStamp } from './lib/util'
import { agreementRoutes } from './routes/agreements'
import { approvalRoutes } from './routes/approvals'
import { auditRoutes } from './routes/audit'
import { authRoutes } from './routes/auth'
import { bootstrapRoutes } from './routes/bootstrap'
import { masterRoutes } from './routes/master'
import { measureRoutes } from './routes/measures'
import { measureResultRoutes } from './routes/measureResults'
import { attachmentRoutes } from './routes/attachments'
import { reviewScheduleRoutes } from './routes/reviewSchedules'
import { compareRoutes } from './routes/compare'
import { exportRoutes } from './routes/export'
import { systemRoutes } from './routes/system'
import { versionRoutes } from './routes/versions'

// Error handler, security headers, CORS, JWT, docs and the auth guard are
// registered by createApp() before any route, so they cover every module.
const app = createApp()
systemRoutes(app)
authRoutes(app)
bootstrapRoutes(app)
masterRoutes(app)
agreementRoutes(app)
versionRoutes(app)
approvalRoutes(app)
measureRoutes(app)
measureResultRoutes(app)
attachmentRoutes(app)
reviewScheduleRoutes(app)
compareRoutes(app)
exportRoutes(app)
auditRoutes(app)

// ── Startup ───────────────────────────────────────────────────────────────────

await initializeDatabaseOnce()

const shouldInitOnly = process.argv.includes('--init-db')

if (shouldInitOnly) {
  console.log(`${utcLogStamp()} database initialized.`)
  await pool.end()
} else {
  await reconcileActiveVersions()
  // Approved versions whose effective date arrives later are activated here.
  setInterval(() => {
    reconcileActiveVersions().catch((error) => console.error(`${utcLogStamp()} scheduled reconcile failed`, error))
  }, 60 * 60 * 1000)
  // The app answers an over-long Content-Length with a JSON 413 before reading
  // the body, and refuses bodies without a declared length (411). Bun's own
  // cap, above both the JSON and the upload limits, is the last backstop: Bun
  // refuses anything bigger with a bare 413 without buffering it.
  app.listen({ port: API_PORT, maxRequestBodySize: Math.max(2 * MAX_REQUEST_BODY_BYTES, ATTACHMENT_MAX_REQUEST_BYTES + 1024 * 1024) })
  console.log(`${utcLogStamp()} API listening on http://127.0.0.1:${API_PORT}`)
}
