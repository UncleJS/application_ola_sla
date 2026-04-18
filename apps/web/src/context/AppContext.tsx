import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiClient } from '../lib/api'

const API_URL = 'http://127.0.0.1:10201'

export type StakeholderType = 'user' | 'team' | 'client' | 'supplier'
export type RaciRoleCode = 'R' | 'A' | 'C' | 'I'

export interface RaciRowDraft {
  rowKey: string
  roleCode: RaciRoleCode
  stakeholderType: StakeholderType
  entityId: string
  notes: string
}

export function assignmentToDraft(r: any, idx: number): RaciRowDraft {
  let stakeholderType: StakeholderType = 'user'
  let entityId = ''
  if (r.userAccountId) { stakeholderType = 'user'; entityId = String(r.userAccountId) }
  else if (r.internalTeamId) { stakeholderType = 'team'; entityId = String(r.internalTeamId) }
  else if (r.clientId) { stakeholderType = 'client'; entityId = String(r.clientId) }
  else if (r.supplierId) { stakeholderType = 'supplier'; entityId = String(r.supplierId) }
  return { rowKey: `loaded-${idx}-${r.roleCode}`, roleCode: r.roleCode, stakeholderType, entityId, notes: r.notes ?? '' }
}

export function draftRowToAssignment(row: RaciRowDraft) {
  return {
    roleCode: row.roleCode,
    userAccountId: row.stakeholderType === 'user' && row.entityId ? Number(row.entityId) : null,
    internalTeamId: row.stakeholderType === 'team' && row.entityId ? Number(row.entityId) : null,
    clientId: row.stakeholderType === 'client' && row.entityId ? Number(row.entityId) : null,
    supplierId: row.stakeholderType === 'supplier' && row.entityId ? Number(row.entityId) : null,
    notes: row.notes || null,
  }
}

export function newRaciRow(): RaciRowDraft {
  return { rowKey: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`, roleCode: 'R', stakeholderType: 'user', entityId: '', notes: '' }
}

interface AppContextValue {
  token: string | null
  user: any | null
  bootstrap: any | null
  api: ApiClient
  busy: boolean
  error: string | null
  setError: (msg: string | null) => void
  login: (emailAddress: string, password: string) => Promise<void>
  logout: () => void
  reloadBootstrap: () => Promise<void>
  entityOptions: (type: StakeholderType) => { id: string; label: string }[]
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('agreement-token'))
  const [user, setUser] = useState<any>(() => {
    const raw = localStorage.getItem('agreement-user')
    return raw ? JSON.parse(raw) : null
  })
  const [bootstrap, setBootstrap] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const api = useMemo(() => new ApiClient({ baseUrl: API_URL, token }), [token])

  async function reloadBootstrap() {
    if (!token) return
    try {
      const data = await api.getBootstrap()
      setBootstrap(data)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  useEffect(() => {
    if (token) void reloadBootstrap()
  }, [token])

  async function login(emailAddress: string, password: string) {
    setBusy(true)
    setError(null)
    try {
      const result = await api.login({ emailAddress, password })
      localStorage.setItem('agreement-token', result.token)
      localStorage.setItem('agreement-user', JSON.stringify(result.user))
      setToken(result.token)
      setUser(result.user)
    } catch (e) {
      setError((e as Error).message)
      throw e
    } finally {
      setBusy(false)
    }
  }

  function logout() {
    localStorage.removeItem('agreement-token')
    localStorage.removeItem('agreement-user')
    setToken(null)
    setUser(null)
    setBootstrap(null)
  }

  function entityOptions(type: StakeholderType): { id: string; label: string }[] {
    if (!bootstrap) return []
    switch (type) {
      case 'user': return (bootstrap.masterData?.users ?? []).map((u: any) => ({ id: String(u.userAccountId), label: u.fullName }))
      case 'team': return (bootstrap.masterData?.internalTeams ?? []).map((t: any) => ({ id: String(t.internalTeamId), label: t.teamName }))
      case 'client': return (bootstrap.masterData?.clients ?? []).map((c: any) => ({ id: String(c.clientId), label: c.clientName }))
      case 'supplier': return (bootstrap.masterData?.suppliers ?? []).map((s: any) => ({ id: String(s.supplierId), label: s.supplierName }))
    }
  }

  return (
    <AppContext.Provider value={{ token, user, bootstrap, api, busy, error, setError, login, logout, reloadBootstrap, entityOptions }}>
      {children}
    </AppContext.Provider>
  )
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
