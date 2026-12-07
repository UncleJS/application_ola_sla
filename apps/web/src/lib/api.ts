// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type {
  AgreementDetail,
  AttachmentList,
  AuditRow,
  Bootstrap,
  ComplianceDashboard,
  CurrentAgreementRow,
  DashboardReviews,
  ListResponse,
  MasterData,
  MasterRow,
  Measure,
  MeasureResultInput,
  MeasureResults,
  ResultImportReport,
  VersionComparison,
  VersionList,
} from './types'
import { fileNameFromDisposition } from './download'

/** Formats GET /agreement-versions/{id}/export offers. */
export type ExportFormat = 'md' | 'html'

export type ApiConfig = {
  baseUrl: string
  token: string | null
  /** Invoked when an authenticated request returns 401 (expired/invalid token or archived user). */
  onUnauthorized?: (reason: string, rejectedToken: string) => void
}

/** Error thrown for any non-2xx response. `status` is the HTTP status (0 for network errors). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'ApiError'
  }
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: 'Your session has expired. Please sign in again.',
  403: 'You do not have permission to do that.',
  409: 'That conflicts with the current state. Reload and try again.',
  413: 'That is too large to send. Shorten the text or document and try again.',
  415: 'The request was sent in a format the server does not accept.',
  422: 'Some values are not valid. Check the form and try again.',
  429: 'Too many attempts. Wait a moment and try again.',
  503: 'The service is temporarily unavailable. Try again in a moment.',
}

/** True when the error is the result of an aborted fetch (component unmounted). */
export function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError'
}

export class ApiClient {
  constructor(private readonly config: ApiConfig) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await this.send(path, init)
    return (await response.json().catch(() => ({}))) as T
  }

  /** Sends the request with auth and returns the response; throws ApiError for any non-2xx. */
  private async send(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers)
    // FormData bodies get their multipart Content-Type (with boundary) from the browser.
    if (!(init?.body instanceof FormData)) headers.set('Content-Type', 'application/json')
    if (this.config.token) {
      headers.set('Authorization', `Bearer ${this.config.token}`)
    }

    const response = await fetch(`${this.config.baseUrl}${path}`, {
      ...init,
      headers,
    })

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      const serverMessage = typeof payload?.message === 'string' ? payload.message
        : typeof payload?.error === 'string' ? payload.error
        : null
      const message = serverMessage ?? FALLBACK_MESSAGES[response.status] ?? `Request failed (${response.status})`
      // A 401 on an authenticated call means the token expired, was revoked or the user was
      // archived: clear the session and return to login with the reason.
      // (Login's own 401 is just bad credentials.)
      if (response.status === 401 && this.config.token && path !== '/auth/login') {
        const reason = serverMessage ?? FALLBACK_MESSAGES[401]
        this.config.onUnauthorized?.(reason, this.config.token)
        throw new ApiError(reason, 401)
      }
      throw new ApiError(message, response.status)
    }
    return response
  }

  listAttachments(versionId: number, signal?: AbortSignal, options: { includeArchived?: boolean } = {}) {
    const query = options.includeArchived ? '?includeArchived=true' : ''
    return this.request<AttachmentList>(`/agreement-versions/${versionId}/attachments${query}`, { signal })
  }

  /** Multipart upload with a single `file` part. */
  uploadAttachment(versionId: number, file: File) {
    const body = new FormData()
    body.append('file', file)
    return this.request<AttachmentList & { agreementAttachmentId: number }>(`/agreement-versions/${versionId}/attachments`, { method: 'POST', body })
  }

  /** The file bytes; needs the Bearer token, so it cannot be a plain link. */
  async downloadAttachment(attachmentId: number, signal?: AbortSignal): Promise<Blob> {
    const response = await this.send(`/attachments/${attachmentId}/download`, { signal })
    return response.blob()
  }

  /** A version exported as Markdown or HTML, with the server's file name. */
  async exportVersion(versionId: number, format: ExportFormat, signal?: AbortSignal): Promise<{ blob: Blob; fileName: string }> {
    const response = await this.send(`/agreement-versions/${versionId}/export?format=${format}`, { signal })
    const fileName = fileNameFromDisposition(response.headers.get('content-disposition'), `agreement-version-${versionId}.${format}`)
    return { blob: await response.blob(), fileName }
  }

  archiveAttachment(attachmentId: number, reason: string | null) {
    return this.request<AttachmentList>(`/attachments/${attachmentId}/archive`, { method: 'POST', body: JSON.stringify({ reason }) })
  }

  restoreAttachment(attachmentId: number) {
    return this.request<AttachmentList>(`/attachments/${attachmentId}/restore`, { method: 'POST' })
  }

  login(input: { emailAddress: string; password: string }) {
    return this.request<{ token: string; user: unknown }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    })
  }

  getBootstrap(signal?: AbortSignal) {
    return this.request<Bootstrap>('/bootstrap', { signal })
  }

  getAgreement(agreementId: number, signal?: AbortSignal) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}`, { signal })
  }

  listVersions(agreementId: number, signal?: AbortSignal) {
    return this.request<VersionList>(`/agreements/${agreementId}/versions`, { signal })
  }

  compareVersions(agreementId: number, fromVersionId: number, toVersionId: number, signal?: AbortSignal) {
    const query = new URLSearchParams({ from: String(fromVersionId), to: String(toVersionId) })
    return this.request<VersionComparison>(`/agreements/${agreementId}/compare?${query}`, { signal })
  }

  listAgreements(signal?: AbortSignal, includeArchived = false) {
    const query = includeArchived ? '?includeArchived=true' : ''
    return this.request<ListResponse<CurrentAgreementRow>>(`/agreements${query}`, { signal })
  }

  /** Self-service password change; returns a fresh token (all older tokens are revoked). */
  changePassword(body: { currentPassword: string; newPassword: string }) {
    return this.request<{ ok: true; token: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  archiveAgreement(agreementId: number, reason: string) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  }

  restoreAgreement(agreementId: number) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}/restore`, { method: 'POST' })
  }

  saveReviewSchedule(agreementId: number, payload: { reviewFrequencyMonths: number; nextReviewDate: string; reviewOwnerTeamId: number | null }) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}/review-schedule`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
  }

  removeReviewSchedule(agreementId: number) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}/review-schedule`, { method: 'DELETE' })
  }

  completeReview(agreementId: number, expectedNextReviewDate: string, notes: string | null) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}/review-schedule/complete`, {
      method: 'POST',
      body: JSON.stringify({ expectedNextReviewDate, notes }),
    })
  }

  getNextAgreementCode(type: 'SLA' | 'OLA', signal?: AbortSignal) {
    return this.request<{ code: string }>(`/agreements/next-code?type=${type}`, { signal })
  }

  createMaster(path: string, body: Record<string, unknown>) {
    return this.request<MasterRow>(path, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateMaster(path: string, id: number, body: Record<string, unknown>) {
    return this.request<unknown>(`${path}/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  archiveMaster(path: string, id: number, reason: string) {
    return this.request<unknown>(`${path}/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  }

  restoreMaster(path: string, id: number) {
    return this.request<unknown>(`${path}/${id}/restore`, {
      method: 'POST',
    })
  }

  getArchivedMaster(signal?: AbortSignal) {
    return this.request<MasterData>('/master/archived', { signal })
  }

  createAgreement(body: Record<string, unknown>) {
    return this.request<AgreementDetail>('/agreements', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  cloneVersion(agreementId: number, body: Record<string, unknown>) {
    return this.request<AgreementDetail>(`/agreements/${agreementId}/versions`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateVersion(versionId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  updateRaci(versionId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}/raci`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  /** Replace the version's parties (the whole list; empty clears it). */
  updateParties(versionId: number, parties: unknown[]) {
    return this.request<unknown>(`/agreement-versions/${versionId}/parties`, {
      method: 'PUT',
      body: JSON.stringify({ parties }),
    })
  }

  transitionStatus(versionId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}/status`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  decideApproval(versionId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}/approvals`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  /** Archived measures are left out unless `includeArchived` is set. The flag is always sent explicitly. */
  listMeasures(versionId: number, signal?: AbortSignal, options: { includeArchived?: boolean } = {}) {
    const query = `?includeArchived=${options.includeArchived ? 'true' : 'false'}`
    return this.request<ListResponse<Measure>>(`/agreement-versions/${versionId}/measures${query}`, { signal })
  }

  createMeasure(versionId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}/measures`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  updateMeasure(versionId: number, measureId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}/measures/${measureId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  /**
   * Measures are archive-only (never hard-deleted):
   * POST /agreement-versions/:versionId/measures/:measureId/archive with { reason }.
   */
  archiveMeasure(versionId: number, measureId: number, reason: string) {
    return this.request<unknown>(`/agreement-versions/${versionId}/measures/${measureId}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  }

  /** POST /agreement-versions/:versionId/measures/:measureId/restore. */
  restoreMeasure(versionId: number, measureId: number) {
    return this.request<unknown>(`/agreement-versions/${versionId}/measures/${measureId}/restore`, {
      method: 'POST',
    })
  }

  replaceMeasureRaci(versionId: number, measureId: number, body: Record<string, unknown>) {
    return this.request<unknown>(`/agreement-versions/${versionId}/measures/${measureId}/raci`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  }

  getMeasureHistory(versionId: number, measureId: number, signal?: AbortSignal) {
    return this.request<ListResponse<MasterRow>>(`/agreement-versions/${versionId}/measures/${measureId}/history`, { signal })
  }

  // ── Measure results (KPI actuals) ────────────────────────────────────────

  getMeasureResults(measureId: number, signal?: AbortSignal, options: { includeArchived?: boolean } = {}) {
    return this.request<MeasureResults>(`/measures/${measureId}/results?includeArchived=${options.includeArchived ? 'true' : 'false'}`, { signal })
  }

  createMeasureResult(measureId: number, body: MeasureResultInput) {
    return this.request<MeasureResults & { agreementMeasureResultId: number }>(`/measures/${measureId}/results`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  }

  /** Returns the measure's results, archived ones included. */
  archiveMeasureResult(measureId: number, resultId: number, reason: string) {
    return this.request<MeasureResults>(`/measures/${measureId}/results/${resultId}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    })
  }

  restoreMeasureResult(measureId: number, resultId: number) {
    return this.request<MeasureResults>(`/measures/${measureId}/results/${resultId}/restore`, { method: 'POST' })
  }

  /** CSV import for one measure; `dryRun` checks without writing. */
  importMeasureResults(measureId: number, csv: string, dryRun: boolean) {
    return this.request<ResultImportReport>(`/measures/${measureId}/results/import`, {
      method: 'POST',
      body: JSON.stringify({ csv, dryRun }),
    })
  }

  /** CSV import for several measures of a version (adds a measure_name column). */
  importVersionResults(versionId: number, csv: string, dryRun: boolean) {
    return this.request<ResultImportReport>(`/agreement-versions/${versionId}/results/import`, {
      method: 'POST',
      body: JSON.stringify({ csv, dryRun }),
    })
  }

  getCompliance(months: number, signal?: AbortSignal) {
    return this.request<ComplianceDashboard>(`/dashboard/compliance?months=${months}`, { signal })
  }

  getDashboard(signal?: AbortSignal) {
    return this.request<DashboardReviews>('/dashboard/reviews', { signal })
  }

  getAudit(signal?: AbortSignal) {
    return this.request<ListResponse<AuditRow>>('/audit', { signal })
  }
}
