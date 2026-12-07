// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Shapes of the API responses the web app reads. They are declared as `type`
 * aliases (not interfaces) so every record is assignable to `MasterRow`
 * (`Record<string, unknown>`), which the config-driven master data page needs.
 *
 * Timestamps arrive as ISO 8601 strings in UTC; date-only fields as yyyy-MM-dd.
 * Fields that non-admins may not see (other users' e-mail and admin flag) are optional.
 */

/** A generic record, indexed by field name (master data rows, raw view rows). */
export type MasterRow = Record<string, unknown>

export type Id = number

// ── Users and session ──────────────────────────────────────────────────────

export type CurrentUser = {
  userAccountId: Id
  fullName: string
  emailAddress?: string
  isAdmin?: boolean
  internalTeamId: Id | null
}

export type UserAccount = {
  userAccountId: Id
  fullName: string
  emailAddress?: string
  isAdmin?: boolean | number
  internalTeamId: Id | null
  teamRoleId?: Id | null
  archivedAt?: string | null
  archivedReason?: string | null
}

// ── Master data ────────────────────────────────────────────────────────────

export type Client = { clientId: Id; clientName: string; archivedAt?: string | null }
export type InternalTeam = { internalTeamId: Id; teamName: string; buId?: Id | null; archivedAt?: string | null }
export type Supplier = { supplierId: Id; supplierName: string; archivedAt?: string | null }
export type Service = { serviceId: Id; serviceName: string; serviceCategoryId?: Id | null; archivedAt?: string | null }
export type ServiceCategory = { serviceCategoryId: Id; categoryName: string; archivedAt?: string | null }
export type MeasureCategory = { measureCategoryId: Id; categoryName: string }
export type MeasurementUnit = { measurementUnitId: Id; unitName: string; unitSymbol?: string | null }
export type MeasurementFrequency = { measurementFrequencyId: Id; frequencyName: string }

export type MasterData = {
  clients?: Client[]
  clientAreas?: MasterRow[]
  businessUnits?: MasterRow[]
  internalTeams?: InternalTeam[]
  suppliers?: Supplier[]
  serviceCategories?: ServiceCategory[]
  services?: Service[]
  users?: UserAccount[]
  measureCategories?: MeasureCategory[]
  measurementUnits?: MeasurementUnit[]
  measurementFrequencies?: MeasurementFrequency[]
  teamRoles?: MasterRow[]
}

export type MasterDataKey = keyof MasterData

/** Rows from the database views (snake_case columns). */
export type CurrentAgreementRow = {
  agreement_id: Id
  agreement_code: string
  agreement_title: string
  agreement_type_code: string
  client_name?: string | null
  owning_team_name?: string | null
  status_code?: string | null
  effective_from?: string | null
  review_due_date?: string | null
  /** Only present with includeArchived=true (null for active agreements). */
  archived_at_UTC?: string | null
  archived_reason?: string | null
}

export type DueReviewRow = {
  agreement_id: Id
  /** The current version for a schedule row (null when the agreement has none). */
  agreement_version_id: Id | null
  agreement_code: string
  agreement_title?: string
  agreement_type_code?: string
  version_number?: number | null
  review_due_date: string | null
  /** Negative when overdue. */
  days_until_review?: number | string | null
  /** SCHEDULE: the agreement's review schedule; VERSION: a version's review due date. */
  review_source?: 'SCHEDULE' | 'VERSION'
  review_frequency_months?: number | null
  review_owner_team_id?: Id | null
  review_owner_team_name?: string | null
}

export type PendingApprovalRow = {
  agreement_approval_id: Id
  agreement_id: Id
  agreement_version_id: Id
  agreement_code: string
  version_number?: number
  version_title?: string
  approver_user_id: Id
  status_code?: string
}

export type MissingAccountableRow = MasterRow

/** GET /bootstrap: the signed-in user, lookups and master data (dashboard lists come from /dashboard/reviews). */
export type Bootstrap = {
  currentUser?: CurrentUser
  masterData?: MasterData
}

// ── Agreements ─────────────────────────────────────────────────────────────

export type RaciAssignment = {
  agreementRaciId?: Id
  agreementMeasureRaciId?: Id
  roleCode: string
  roleName?: string
  internalTeamId?: Id | null
  clientId?: Id | null
  supplierId?: Id | null
  notes?: string | null
}

export type AgreementParty = {
  agreementPartyId?: Id
  partyType: string
  roleLabel: string
  clientId?: Id | null
  internalTeamId?: Id | null
  supplierId?: Id | null
  notes?: string | null
}

export type Approval = {
  agreementApprovalId: Id
  agreementVersionId: Id
  approverUserId: Id
  approvalComment?: string | null
  actionedAt?: string | null
  statusCode: string
  voidedAt?: string | null
}

export type Measure = {
  agreementMeasureId: Id
  agreementVersionId: Id
  measureCategoryId: Id | null
  categoryName?: string | null
  measureName: string
  measureDescription?: string | null
  measurementUnitId: Id | null
  unitName?: string | null
  unitSymbol?: string | null
  targetValue?: string | null
  thresholdValue?: string | null
  /** Which way is better when judging results: 1 higher, 0 lower, null inferred. */
  higherIsBetter?: number | boolean | null
  formula?: string | null
  measurementSource?: string | null
  measurementFrequencyId: Id | null
  frequencyName?: string | null
  reportingPeriod?: string | null
  sortOrder?: number | null
  archivedAt?: string | null
  archivedReason?: string | null
  raciAssignments?: RaciAssignment[]
}

export type AgreementVersion = {
  agreementVersionId: Id
  versionNumber: number
  versionTitle: string
  summaryOfChanges?: string | null
  documentBody?: string | null
  documentFormatCode?: string
  effectiveFrom?: string | null
  reviewDueDate?: string | null
  approvalDate?: string | null
  isCurrent?: boolean | number
  createdAt?: string
  updatedAt?: string
  ownerTeamId?: Id | null
  statusCode: string
  services?: { serviceId: Id; serviceName: string }[]
  raciAssignments?: RaciAssignment[]
  parties?: AgreementParty[]
  approvals?: Approval[]
  measures?: Measure[]
}

export type Agreement = {
  agreementId: Id
  agreementCode: string
  agreementTitle: string
  agreementTypeCode: string
  clientId: Id | null
  owningTeamId: Id | null
  currentVersionId?: Id | null
  createdByUserId?: Id | null
  archivedAt?: string | null
  archivedReason?: string | null
}

export type AuditEntry = {
  auditLogId: Id
  entityType?: string
  entityId?: Id
  actionType?: string
  changedByUserId?: Id | null
  changedAt?: string | null
}

/** An agreement's review schedule. Dates are UTC calendar dates (yyyy-MM-dd). */
export type ReviewSchedule = {
  agreementReviewScheduleId: Id
  agreementId: Id
  reviewFrequencyMonths: number
  nextReviewDate: string
  reviewOwnerTeamId: Id | null
  reviewOwnerTeamName?: string | null
  reviewOwnerTeamArchived?: number | boolean | null
  lastReviewedDate?: string | null
  isActive: number | boolean
  createdAt?: string
  updatedAt?: string
}

export type AgreementDetail = {
  agreement: Agreement
  versions: AgreementVersion[]
  /** All schedules, newest first, deactivated ones included. */
  reviewSchedules?: ReviewSchedule[]
  /** The active schedule, or null. */
  reviewSchedule?: ReviewSchedule | null
  audit?: AuditEntry[]
}

export type DashboardReviews = {
  dueReviews?: DueReviewRow[]
  pendingApprovals?: PendingApprovalRow[]
  missingAccountable?: MissingAccountableRow[]
  recentlySuperseded?: MasterRow[]
  /** Number of current (non-archived) agreements. */
  agreementCount?: number
  /** The 8 most recently updated agreements. */
  recentAgreements?: CurrentAgreementRow[]
}

/**
 * An audit log row. Field names differ between API versions, so the page reads
 * them defensively; every field is therefore optional and loosely typed.
 */
export type AuditRow = MasterRow

export type ListResponse<T> = { items: T[] }

// ── Version compare ────────────────────────────────────────────────────────

export type DiffLine = { op: 'equal' | 'add' | 'remove'; text: string }
export type FieldChange = { field: string; label: string; from: string | null; to: string | null }
export type CompareRaciItem = { role: string; target: string; notes: string | null }
export type ComparePartyItem = { partyType: string; party: string; roleLabel: string; notes: string | null }
export type ListDiff<T> = { added: T[]; removed: T[]; changed: { from: T; to: T }[] }
export type CompareVersionHeader = { agreementVersionId: Id; versionNumber: number; versionTitle: string; statusCode: string }

/** GET /agreements/{id}/compare: changes from version `from` to version `to`. */
export type VersionComparison = {
  agreementId: Id
  from: CompareVersionHeader
  to: CompareVersionHeader
  /** Only the fields that differ. */
  fields: FieldChange[]
  services: { added: string[]; removed: string[] }
  parties: ListDiff<ComparePartyItem>
  raci: ListDiff<CompareRaciItem>
  measures: {
    added: string[]
    removed: string[]
    changed: { measureName: string; fields: FieldChange[]; raci: ListDiff<CompareRaciItem> }[]
    unchanged: number
  }
  document: { tooLarge: boolean; added: number; removed: number; lines: DiffLine[] }
}

/** GET /agreements/{id}/versions: the versions without their content, newest first. */
export type VersionList = {
  agreement: { agreementId: Id; agreementCode: string; agreementTitle: string }
  versions: (CompareVersionHeader & { isCurrent?: number | boolean })[]
}

// ── Measure results (KPI actuals) and compliance ───────────────────────────

/** MET: target reached. AT_RISK: target missed, threshold reached. BREACHED: neither. NO_TARGET: no target set. */
export type ResultStatus = 'MET' | 'AT_RISK' | 'BREACHED' | 'NO_TARGET'

/** A recorded result. Periods are inclusive UTC calendar dates (yyyy-MM-dd). */
export type MeasureResult = {
  agreementMeasureResultId: Id
  agreementMeasureId: Id
  periodStart: string
  periodEnd: string
  actualValue: string
  statusCode: ResultStatus
  notes: string | null
  recordedByUserId: Id
  recordedByName: string | null
  createdAt: string
  archivedAt: string | null
  archivedReason: string | null
}

/** GET /measures/{id}/results. */
export type MeasureResults = {
  measure: {
    agreementMeasureId: Id
    agreementVersionId: Id
    agreementId: Id
    measureName: string
    targetValue: string | null
    thresholdValue: string | null
    higherIsBetter: number | null
    effectiveHigherIsBetter: boolean
    versionNumber: number
    versionStatusCode: string
    unitSymbol: string | null
    unitName: string | null
    archivedAt: string | null
    /** Whether results can be recorded at all (permissions are checked on write). */
    canRecord: boolean
  }
  items: MeasureResult[]
}

export type MeasureResultInput = { periodStart: string; periodEnd: string; actualValue: string; notes?: string | null }

export type ResultImportRow = {
  /** Line in the file; the header is line 1. */
  line: number
  measureName: string | null
  agreementMeasureId: Id | null
  periodStart: string | null
  periodEnd: string | null
  actualValue: string | null
  notes: string | null
  statusCode: ResultStatus | null
  problems: string[]
}

/** POST .../results/import: the checked rows; nothing is written on a dry run or when a row has problems. */
export type ResultImportReport = {
  dryRun: boolean
  imported: number
  valid: boolean
  problemCount: number
  rows: ResultImportRow[]
}

export type ComplianceCounts = {
  met: number
  atRisk: number
  breached: number
  noTarget: number
  /** met + atRisk + breached. */
  assessed: number
  /** null when nothing was assessed. */
  compliancePct: number | null
}

export type ComplianceMonth = ComplianceCounts & { month: string }

export type ComplianceBreach = {
  agreementMeasureResultId: Id
  agreementMeasureId: Id
  measureName: string
  agreementId: Id
  agreementCode: string
  agreementTitle: string
  agreementVersionId: Id
  versionNumber: number
  owningTeamName: string | null
  periodStart: string
  periodEnd: string
  actualValue: string
  targetValue: string | null
  thresholdValue: string | null
  unitSymbol: string | null
}

/** GET /dashboard/compliance. Months are yyyy-MM, oldest first; agreements and teams worst first. */
export type ComplianceDashboard = {
  from: string
  overall: ComplianceCounts
  months: ComplianceMonth[]
  agreements: (ComplianceCounts & { agreementId: Id; agreementCode: string; agreementTitle: string; owningTeamName: string | null; trend: ComplianceMonth[] })[]
  teams: (ComplianceCounts & { owningTeamId: Id | null; owningTeamName: string | null })[]
  breaches: ComplianceBreach[]
}

/** An uploaded file attached to an agreement version. */
export type Attachment = {
  agreementAttachmentId: Id
  agreementVersionId: Id
  fileName: string
  mimeType: string | null
  sizeBytes: number | null
  sha256: string | null
  uploadedByUserId: Id
  uploadedByName: string | null
  uploadedAt: string
  archivedAt: string | null
  archivedReason: string | null
}

/** GET /agreement-versions/{id}/attachments. */
export type AttachmentList = {
  agreementVersionId: Id
  canUpload: boolean
  maxSizeBytes: number
  allowedExtensions: string[]
  items: Attachment[]
}
