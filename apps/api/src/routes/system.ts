// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { BaseApp } from '../http/app'
import { openApiDocument } from '../config/env'
import { pool } from '../db/pool'
import { nowUtcIso, utcLogStamp } from '../lib/util'

/** /health gives up on the database after this long and reports 503. */
const HEALTH_DB_TIMEOUT_MS = 3000

export const systemRoutes = (app: BaseApp) =>
  app
  .get('/health', async ({ set }) => {
    // Cheap connectivity probe — migrations run once at startup, never here.
    // Unhealthy (unreachable, stalled or failing database) is a 503 so load
    // balancers and container health checks see it.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        pool.query({ sql: 'SELECT 1', timeout: HEALTH_DB_TIMEOUT_MS }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('database health probe timed out')), HEALTH_DB_TIMEOUT_MS)
        }),
      ])
      return { ok: true, timestamp: nowUtcIso() }
    } catch (error) {
      console.error(`${utcLogStamp()} health check failed: ${error instanceof Error ? error.message : String(error)}`)
      set.status = 503
      set.headers['retry-after'] = '5'
      return { ok: false, timestamp: nowUtcIso(), message: 'The database is unavailable.' }
    } finally {
      clearTimeout(timer)
    }
  })
  .get('/openapi.json', () => openApiDocument)
