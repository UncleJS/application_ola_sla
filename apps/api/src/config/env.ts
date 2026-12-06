// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import YAML from 'yaml'
import { jwtSecretProblem } from '../lib/validation'

export const API_PORT = Number(process.env.API_PORT ?? 10201)

// Fail fast: refuse to start without a strong signing secret. A short or
// placeholder secret would make every token forgeable.
export const JWT_SECRET = process.env.JWT_SECRET ?? ''
const jwtProblem = jwtSecretProblem(JWT_SECRET)
if (jwtProblem) {
  throw new Error(jwtProblem)
}

/** Parse a duration like "8h", "30m", "7d", or plain seconds into seconds. */
function parseDurationSeconds(value: string): number {
  const match = value.trim().match(/^(\d+)\s*([smhd]?)$/i)
  if (!match) {
    throw new Error(`Invalid JWT_EXPIRES_IN value "${value}" — use e.g. "8h", "30m", "7d", or seconds.`)
  }
  const amount = Number(match[1])
  const unit = match[2].toLowerCase()
  const multiplier = unit === 'd' ? 86400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1
  return amount * multiplier
}

export const JWT_EXPIRES_IN_SECONDS = parseDurationSeconds(process.env.JWT_EXPIRES_IN ?? '8h')

const openApiPath = resolve(import.meta.dir, '../../openapi.yaml')
const openApiText = readFileSync(openApiPath, 'utf8')
export const openApiDocument = YAML.parse(openApiText)

// Pin CORS to the web app's origin instead of reflecting any caller.
export const WEB_PORT = Number(process.env.WEB_PORT ?? 10200)
export const ALLOWED_ORIGINS = [`http://127.0.0.1:${WEB_PORT}`, `http://localhost:${WEB_PORT}`]
