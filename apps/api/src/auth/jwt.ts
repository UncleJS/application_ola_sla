// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { jwt } from '@elysiajs/jwt'
import { JWT_SECRET } from '../config/env'

/** Bearer-token signing/verification, exposed to handlers as `jwt`. */
export const jwtPlugin = jwt({ name: 'jwt', secret: JWT_SECRET })
