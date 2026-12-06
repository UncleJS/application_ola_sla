// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { BaseApp } from '../http/app'
import { openApiDocument } from '../config/env'
import { pool } from '../db/pool'
import { nowUtcIso } from '../lib/util'

export const systemRoutes = (app: BaseApp) =>
  app
  .get('/health', async () => {
    // Cheap connectivity probe — migrations run once at startup, never here.
    await pool.query('SELECT 1')
    return { ok: true, timestamp: nowUtcIso() }
  })
  .get('/openapi.json', () => openApiDocument)
