// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

export const AGREEMENT_TYPES = ['SLA', 'OLA'] as const
export const AGREEMENT_STATUSES = [
  'DRAFT',
  'UNDER_REVIEW',
  'APPROVED',
  'ACTIVE',
  'REJECTED',
  'RETIRED',
  'SUPERSEDED',
] as const
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED_FOR_REWORK'] as const
export const RACI_ROLES = ['R', 'A', 'C', 'I'] as const
export const DOCUMENT_FORMATS = ['MARKDOWN', 'HTML', 'TEXT'] as const

// ── Team role codes (user's role within their team) ───────────────────────────
export const TEAM_ROLE_CODES = [
  'SNR_MANAGER',
  'MANAGER',
  'TEAM_LEAD',
  'PRIMARY_ENGINEER',
  'SECONDARY_ENGINEER',
] as const

export type AgreementTypeCode = (typeof AGREEMENT_TYPES)[number]
export type AgreementStatusCode = (typeof AGREEMENT_STATUSES)[number]
export type ApprovalStatusCode = (typeof APPROVAL_STATUSES)[number]
export type RaciRoleCode = (typeof RACI_ROLES)[number]
export type DocumentFormatCode = (typeof DOCUMENT_FORMATS)[number]
export type TeamRoleCode = (typeof TEAM_ROLE_CODES)[number]

// RACI stakeholder types — users are excluded; only teams, clients, suppliers
export type RaciStakeholderType = 'team' | 'client' | 'supplier'

export type PartyType = 'CLIENT' | 'SUPPLIER' | 'TEAM'

export interface AuthUser {
  userAccountId: number
  fullName: string
  emailAddress: string
  isAdmin: boolean
  internalTeamId: number | null
}

export interface MasterRecord {
  id: number
  label: string
}

// ── Org hierarchy types ───────────────────────────────────────────────────────

export interface TeamRole {
  teamRoleId: number
  roleCode: TeamRoleCode
  roleName: string
  sortOrder: number
}

export interface BusinessUnit {
  buId: number
  clientId: number
  clientName?: string
  buName: string
  buCode: string
  description: string | null
  archivedAt: string | null
}

export interface InternalTeam {
  internalTeamId: number
  buId: number | null
  buName?: string | null
  clientId?: number | null
  clientName?: string | null
  teamName: string
  description: string | null
  archivedAt: string | null
}

export interface UserRecord {
  userAccountId: number
  fullName: string
  emailAddress: string
  internalTeamId: number | null
  teamName?: string | null
  teamRoleId: number | null
  teamRoleName?: string | null
  isAdmin: number
  archivedAt: string | null
}

// ── RACI — teams only (no user assignments) ───────────────────────────────────

export interface RaciAssignmentInput {
  roleCode: RaciRoleCode
  /** Team responsible/accountable/consulted/informed */
  internalTeamId?: number | null
  clientId?: number | null
  supplierId?: number | null
  notes?: string | null
}

export interface PartyLinkInput {
  partyType: PartyType
  roleLabel: string
  clientId?: number | null
  internalTeamId?: number | null
  supplierId?: number | null
  notes?: string | null
}

// ── Agreement version — ownership is team-based ───────────────────────────────

export interface AgreementVersionPayload {
  versionTitle: string
  summaryOfChanges?: string | null
  documentBody?: string | null
  documentFormatCode?: DocumentFormatCode
  effectiveFrom?: string | null
  reviewDueDate?: string | null
  ownerTeamId?: number | null       // was ownerUserId
  serviceIds?: number[]
  partyLinks?: PartyLinkInput[]
}

export interface AgreementCreatePayload extends AgreementVersionPayload {
  agreementTypeCode: AgreementTypeCode
  agreementCode: string
  agreementTitle: string
  clientId?: number | null
  owningTeamId?: number | null
  raciAssignments?: RaciAssignmentInput[]
}

// ── Measure lookup types ───────────────────────────────────────────────────────

export interface MeasureCategory {
  measureCategoryId: number
  categoryCode: string
  categoryName: string
  archivedAt: string | null
}

export interface MeasurementUnit {
  measurementUnitId: number
  unitCode: string
  unitName: string
  unitSymbol: string | null
  archivedAt: string | null
}

export interface MeasurementFrequency {
  measurementFrequencyId: number
  frequencyCode: string
  frequencyName: string
  archivedAt: string | null
}

// ── Measure content types ─────────────────────────────────────────────────────

export interface MeasureRaciAssignment {
  agreementMeasureRaciId?: number
  roleCode: RaciRoleCode
  internalTeamId?: number | null
  clientId?: number | null
  supplierId?: number | null
  notes?: string | null
}

export interface AgreementMeasure {
  agreementMeasureId: number
  agreementVersionId: number
  measureCategoryId: number | null
  categoryName?: string | null
  measureName: string
  measureDescription: string | null
  measurementUnitId: number | null
  unitName?: string | null
  unitSymbol?: string | null
  targetValue: string | null
  thresholdValue: string | null
  formula: string | null
  measurementSource: string | null
  measurementFrequencyId: number | null
  frequencyName?: string | null
  reportingPeriod: string | null
  sortOrder: number
  raciAssignments: MeasureRaciAssignment[]
  /** ISO 8601 UTC; null while the measure is active. */
  archivedAt?: string | null
  archivedReason?: string | null
  createdAt: string
  updatedAt: string
}

export interface MeasureCreateInput {
  measureCategoryId?: number | null
  measureName: string
  measureDescription?: string | null
  measurementUnitId?: number | null
  targetValue?: string | null
  thresholdValue?: string | null
  formula?: string | null
  measurementSource?: string | null
  measurementFrequencyId?: number | null
  reportingPeriod?: string | null
  sortOrder?: number
}

export interface MeasureHistoryEntry {
  agreementMeasureHistoryId: number
  agreementMeasureId: number
  /** DELETE appears only in history written before measures became archive-only. */
  changeType: 'CREATE' | 'UPDATE' | 'ARCHIVE' | 'RESTORE' | 'DELETE'
  snapshot: AgreementMeasure | { before: AgreementMeasure; after: AgreementMeasure }
  changedByUserId: number | null
  changedAt: string
}

/** Error body returned by the API for every non-2xx response. */
export interface ApiErrorBody {
  message: string
  /** Same text as `message`, kept for older clients. */
  error: string
}
