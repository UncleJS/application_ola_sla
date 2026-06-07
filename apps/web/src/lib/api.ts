export type ApiConfig = {
  baseUrl: string
  token: string | null
  /** Invoked when an authenticated request returns 401 (expired/invalid token). */
  onUnauthorized?: () => void
}

export class ApiClient {
  constructor(private readonly config: ApiConfig) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers)
    headers.set('Content-Type', 'application/json')
    if (this.config.token) {
      headers.set('Authorization', `Bearer ${this.config.token}`)
    }

    const response = await fetch(`${this.config.baseUrl}${path}`, {
      ...init,
      headers,
    })

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      // A 401 on an authenticated call means the token expired or was revoked —
      // clear the session and return to login. (Login's own 401 is just bad credentials.)
      if (response.status === 401 && this.config.token && path !== '/auth/login') {
        this.config.onUnauthorized?.()
        throw new Error('Your session has expired. Please sign in again.')
      }
      throw new Error(payload.error ?? 'Request failed')
    }
    return payload as T
  }

  login(input: { emailAddress: string; password: string }) {
    return this.request<{ token: string; user: unknown }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  }

  getBootstrap() {
    return this.request<any>('/bootstrap')
  }

  getAgreement(agreementId: number) {
    return this.request<any>(`/agreements/${agreementId}`)
  }

  listAgreements() {
    return this.request<{ items: any[] }>('/agreements')
  }

  getNextAgreementCode(type: 'SLA' | 'OLA') {
    return this.request<{ code: string }>(`/agreements/next-code?type=${type}`)
  }

  createMaster(path: string, body: Record<string, unknown>) {
    return this.request<any>(path, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateMaster(path: string, id: number, body: Record<string, unknown>) {
    return this.request<any>(`${path}/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  archiveMaster(path: string, id: number, reason: string) {
    return this.request<any>(`${path}/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  }

  restoreMaster(path: string, id: number) {
    return this.request<any>(`${path}/${id}/restore`, {
      method: 'POST',
    })
  }

  getArchivedMaster() {
    return this.request<any>('/master/archived')
  }

  createAgreement(body: Record<string, unknown>) {
    return this.request<any>('/agreements', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  cloneVersion(agreementId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreements/${agreementId}/versions`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateVersion(versionId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  updateRaci(versionId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}/raci`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  transitionStatus(versionId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}/status`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  decideApproval(versionId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}/approvals`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  listMeasures(versionId: number) {
    return this.request<any>(`/agreement-versions/${versionId}/measures`)
  }

  createMeasure(versionId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}/measures`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateMeasure(versionId: number, measureId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}/measures/${measureId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  deleteMeasure(versionId: number, measureId: number) {
    return this.request<any>(`/agreement-versions/${versionId}/measures/${measureId}`, {
      method: 'DELETE',
    })
  }

  replaceMeasureRaci(versionId: number, measureId: number, body: Record<string, unknown>) {
    return this.request<any>(`/agreement-versions/${versionId}/measures/${measureId}/raci`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  getMeasureHistory(versionId: number, measureId: number) {
    return this.request<any>(`/agreement-versions/${versionId}/measures/${measureId}/history`)
  }

  getDashboard() {
    return this.request<any>('/dashboard/reviews')
  }

  getAudit() {
    return this.request<any>('/audit')
  }
}
