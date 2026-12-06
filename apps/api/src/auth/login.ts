// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { LoginGuard } from '../lib/rateLimit'

export async function hashPassword(value: string) {
  return Bun.password.hash(value)
}

// Verified against for unknown e-mail addresses so a failed login costs the
// same whether or not the account exists (no user enumeration by timing).
export const DUMMY_PASSWORD_HASH = await Bun.password.hash(crypto.randomUUID())

// 30 failed logins per IP per 15 minutes; per account, 5 free failures, then
// exponential backoff from 1 s up to 15 minutes.
export const loginGuard = new LoginGuard(30, 15 * 60 * 1000)
