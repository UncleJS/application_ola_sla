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

export type AgreementTypeCode = (typeof AGREEMENT_TYPES)[number]
export type AgreementStatusCode = (typeof AGREEMENT_STATUSES)[number]
export type ApprovalStatusCode = (typeof APPROVAL_STATUSES)[number]
export type RaciRoleCode = (typeof RACI_ROLES)[number]
export type DocumentFormatCode = (typeof DOCUMENT_FORMATS)[number]

export type PartyType = 'CUSTOMER' | 'SUPPLIER' | 'TEAM' | 'ORGANISATION'

export interface AuthUser {
  userAccountId: number
  fullName: string
  emailAddress: string
  isAdmin: boolean
}

export interface MasterRecord {
  id: number
  label: string
}

export interface RaciAssignmentInput {
  roleCode: RaciRoleCode
  userAccountId?: number | null
  internalTeamId?: number | null
  organisationId?: number | null
  customerId?: number | null
  supplierId?: number | null
  notes?: string | null
}

export interface PartyLinkInput {
  partyType: PartyType
  roleLabel: string
  organisationId?: number | null
  customerId?: number | null
  internalTeamId?: number | null
  supplierId?: number | null
  notes?: string | null
}

export interface AgreementVersionPayload {
  versionTitle: string
  summaryOfChanges?: string | null
  documentBody?: string | null
  documentFormatCode?: DocumentFormatCode
  effectiveFrom?: string | null
  reviewDueDate?: string | null
  ownerUserId?: number | null
  serviceIds?: number[]
  partyLinks?: PartyLinkInput[]
}

export interface AgreementCreatePayload extends AgreementVersionPayload {
  agreementTypeCode: AgreementTypeCode
  agreementCode: string
  agreementTitle: string
  customerId?: number | null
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
  userAccountId?: number | null
  internalTeamId?: number | null
  organisationId?: number | null
  customerId?: number | null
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
  changeType: 'CREATE' | 'UPDATE' | 'DELETE'
  snapshot: AgreementMeasure
  changedByUserId: number | null
  changedAt: string
}
