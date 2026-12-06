// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { jwt } from '@elysiajs/jwt'
import { JWT_EXPIRES_IN_SECONDS, JWT_SECRET } from '../config/env'

/** Bearer-token signing/verification, exposed to handlers as `jwt`. */
export const jwtPlugin = jwt({ name: 'jwt', secret: JWT_SECRET })

type TokenSigner = { sign: (payload: { sub: string; userAccountId: number; tv: number; exp: number }) => Promise<string> }

/**
 * Sign a session token. `tv` is the user's token_version, read in the same
 * SELECT as the password hash (login) or in the transaction that changed it.
 */
export function signSessionToken(signer: TokenSigner, user: { userAccountId: number; tokenVersion: number }) {
  return signer.sign({
    sub: String(user.userAccountId),
    userAccountId: user.userAccountId,
    tv: Number(user.tokenVersion),
    // Standard JWT expiry claim, verified on every request; the plugin adds `iat`.
    exp: Math.floor(Date.now() / 1000) + JWT_EXPIRES_IN_SECONDS,
  })
}
