// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiClient, isAbortError } from '../lib/api'
import type { StakeholderType } from '../lib/raci'
import type { Bootstrap, CurrentUser } from '../lib/types'
import { AppContext, type AppContextValue } from './useApp'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://127.0.0.1:10201'

function readStoredUser(): CurrentUser | null {
  try {
    const raw = localStorage.getItem('agreement-user')
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' && 'userAccountId' in parsed ? (parsed as CurrentUser) : null
  } catch {
    // Corrupt or unreadable storage: treat as signed out.
    return null
  }
}

function readStoredToken() {
  try {
    return localStorage.getItem('agreement-token')
  } catch {
    return null
  }
}



export function AppProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(readStoredToken)
  const [user, setUser] = useState<CurrentUser | null>(readStoredUser)
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sessionEndReason, setSessionEndReason] = useState<string | null>(null)

  const logout = useCallback((reason?: string) => {
    try {
      localStorage.removeItem('agreement-token')
      localStorage.removeItem('agreement-user')
    } catch {
      // Storage unavailable: the in-memory session is still cleared below.
    }
    setToken(null)
    setUser(null)
    setBootstrap(null)
    setError(null)
    setSessionEndReason(reason ?? null)
  }, [])

  // Another tab may already hold a newer token (e.g. after a password change there):
  // adopt it instead of wiping the shared storage. Only a token that is still the stored one ends the session.
  const handleUnauthorized = useCallback((reason: string, rejectedToken: string) => {
    const stored = readStoredToken()
    if (stored && stored !== rejectedToken) {
      setToken(stored)
      setUser(readStoredUser())
      return
    }
    logout(reason)
  }, [logout])

  const tokenRef = useRef(token)
  useEffect(() => { tokenRef.current = token }, [token])

  const api = useMemo(
    () => new ApiClient({ baseUrl: API_URL, token, onUnauthorized: handleUnauthorized }),
    [token, handleUnauthorized],
  )

  // Keep tabs in step: a login, token refresh or logout in another tab applies here too.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== 'agreement-token' && event.key !== 'agreement-user') return
      const stored = readStoredToken()
      if (!stored) {
        if (tokenRef.current) {
          setToken(null)
          setUser(null)
          setBootstrap(null)
          setSessionEndReason('You were signed out in another tab.')
        }
        return
      }
      setToken(stored)
      setUser(readStoredUser())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const bootstrapAbort = useRef<AbortController | null>(null)

  const reloadBootstrap = useCallback(async () => {
    if (!token) return
    bootstrapAbort.current?.abort()
    const controller = new AbortController()
    bootstrapAbort.current = controller
    try {
      const data = await api.getBootstrap(controller.signal)
      setBootstrap(data)
    } catch (e) {
      if (!isAbortError(e)) setError((e as Error).message)
    }
  }, [api, token])

  useEffect(() => {
    if (token) void reloadBootstrap()
    return () => bootstrapAbort.current?.abort()
  }, [token, reloadBootstrap])

  const login = useCallback(async (emailAddress: string, password: string) => {
    setBusy(true)
    setError(null)
    try {
      const result = await api.login({ emailAddress, password })
      try {
        localStorage.setItem('agreement-token', result.token)
        localStorage.setItem('agreement-user', JSON.stringify(result.user))
      } catch {
        // Storage unavailable: keep the session in memory only.
      }
      setSessionEndReason(null)
      setToken(result.token)
      setUser(result.user as CurrentUser)
    } finally {
      setBusy(false)
    }
  }, [api])

  const replaceToken = useCallback((fresh: string) => {
    try {
      localStorage.setItem('agreement-token', fresh)
    } catch {
      // Storage unavailable: keep the session in memory only.
    }
    setToken(fresh)
  }, [])

  const entityOptions = useCallback((type: StakeholderType): { id: string; label: string }[] => {
    if (!bootstrap) return []
    switch (type) {
      case 'team': return (bootstrap.masterData?.internalTeams ?? []).map((t) => ({ id: String(t.internalTeamId), label: t.teamName }))
      case 'client': return (bootstrap.masterData?.clients ?? []).map((c) => ({ id: String(c.clientId), label: c.clientName }))
      case 'supplier': return (bootstrap.masterData?.suppliers ?? []).map((s) => ({ id: String(s.supplierId), label: s.supplierName }))
    }
  }, [bootstrap])

  const value = useMemo<AppContextValue>(() => ({
    token,
    user,
    // bootstrap.currentUser is the server's current view of the account; the login copy is the fallback.
    isAdmin: Boolean((bootstrap?.currentUser ?? user)?.isAdmin),
    sessionEndReason,
    bootstrap,
    api,
    busy,
    error,
    setError,
    login,
    logout,
    replaceToken,
    reloadBootstrap,
    entityOptions,
  }), [token, user, sessionEndReason, bootstrap, api, busy, error, login, logout, replaceToken, reloadBootstrap, entityOptions])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

