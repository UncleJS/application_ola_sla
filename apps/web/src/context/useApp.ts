// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { createContext, useContext, useMemo } from 'react'
import type { ApiClient } from '../lib/api'
import type { StakeholderType } from '../lib/raci'
import type { Bootstrap, CurrentUser } from '../lib/types'

export interface AppContextValue {
  token: string | null
  user: CurrentUser | null
  /** True when the signed-in user may change master data and other admin-only records. */
  isAdmin: boolean
  /** Why the last session ended (e.g. token expired, account archived); shown on the login page. */
  sessionEndReason: string | null
  bootstrap: Bootstrap | null
  api: ApiClient
  busy: boolean
  error: string | null
  setError: (msg: string | null) => void
  login: (emailAddress: string, password: string) => Promise<void>
  logout: (reason?: string) => void
  /** Swap in a fresh session token (after changing your own password). */
  replaceToken: (token: string) => void
  reloadBootstrap: () => Promise<void>
  entityOptions: (type: StakeholderType) => { id: string; label: string }[]
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}

/** Memoized id → display-name lookup maps built from bootstrap master data. */
export function useBootstrapMaps() {
  const { bootstrap } = useApp()
  return useMemo(() => {
    const md = bootstrap?.masterData ?? {}
    const toMap = <T>(list: T[] | undefined, id: (item: T) => number, label: (item: T) => string): Record<string, string> =>
      Object.fromEntries((list ?? []).map((item) => [id(item), label(item)]))
    return {
      userMap: toMap(md.users, (u) => u.userAccountId, (u) => u.fullName),
      teamMap: toMap(md.internalTeams, (t) => t.internalTeamId, (t) => t.teamName),
      clientMap: toMap(md.clients, (c) => c.clientId, (c) => c.clientName),
      supplierMap: toMap(md.suppliers, (s) => s.supplierId, (s) => s.supplierName),
    }
  }, [bootstrap])
}
