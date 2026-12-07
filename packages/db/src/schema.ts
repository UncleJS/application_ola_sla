// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import {
  bigint,
  date,
  datetime,
  decimal,
  int,
  json,
  longtext,
  mysqlTable,
  text,
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core'
import { sql } from 'drizzle-orm'

const utcNow = sql`UTC_TIMESTAMP()`

export const agreementType = mysqlTable('agreement_type', {
  agreementTypeId: int('agreement_type_id').autoincrement().primaryKey(),
  typeCode: varchar('type_code', { length: 50 }).notNull(),
  typeName: varchar('type_name', { length: 100 }).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const agreementStatus = mysqlTable('agreement_status', {
  agreementStatusId: int('agreement_status_id').autoincrement().primaryKey(),
  statusCode: varchar('status_code', { length: 50 }).notNull(),
  statusName: varchar('status_name', { length: 100 }).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const approvalStatus = mysqlTable('approval_status', {
  approvalStatusId: int('approval_status_id').autoincrement().primaryKey(),
  statusCode: varchar('status_code', { length: 50 }).notNull(),
  statusName: varchar('status_name', { length: 100 }).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const raciRole = mysqlTable('raci_role', {
  raciRoleId: int('raci_role_id').autoincrement().primaryKey(),
  roleCode: varchar('role_code', { length: 20 }).notNull(),
  roleName: varchar('role_name', { length: 50 }).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const documentFormat = mysqlTable('document_format', {
  documentFormatId: int('document_format_id').autoincrement().primaryKey(),
  formatCode: varchar('format_code', { length: 50 }).notNull(),
  formatName: varchar('format_name', { length: 100 }).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

// ── Team role lookup (Snr Manager, Manager, Team Lead, Primary Engineer, Secondary Engineer) ──
export const teamRole = mysqlTable('team_role', {
  teamRoleId: int('team_role_id').autoincrement().primaryKey(),
  roleCode: varchar('role_code', { length: 50 }).notNull(),
  roleName: varchar('role_name', { length: 100 }).notNull(),
  sortOrder: int('sort_order').default(0).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const client = mysqlTable('client', {
  clientId: int('client_id').autoincrement().primaryKey(),
  clientName: varchar('client_name', { length: 255 }).notNull(),
  clientType: varchar('client_type', { length: 100 }),
  clientCode: varchar('client_code', { length: 100 }).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

// ── Business Unit — owned by a client ──────────────────────────────────────────
export const businessUnit = mysqlTable('business_unit', {
  buId: int('bu_id').autoincrement().primaryKey(),
  clientId: int('client_id').notNull(),
  buName: varchar('bu_name', { length: 200 }).notNull(),
  buCode: varchar('bu_code', { length: 50 }).notNull(),
  description: text('description'),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const clientArea = mysqlTable('client_area', {
  clientAreaId: int('client_area_id').autoincrement().primaryKey(),
  clientId: int('client_id').notNull(),
  areaName: varchar('area_name', { length: 255 }).notNull(),
  areaType: varchar('area_type', { length: 100 }),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

// ── Internal Team — owned by a Business Unit ───────────────────────────────────
export const internalTeam = mysqlTable('internal_team', {
  internalTeamId: int('internal_team_id').autoincrement().primaryKey(),
  buId: int('bu_id'),  // nullable for migration; enforce via API for new records
  teamName: varchar('team_name', { length: 255 }).notNull(),
  description: text('description'),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const supplier = mysqlTable('supplier', {
  supplierId: int('supplier_id').autoincrement().primaryKey(),
  supplierCode: varchar('supplier_code', { length: 100 }).notNull(),
  supplierName: varchar('supplier_name', { length: 255 }).notNull(),
  supplierType: varchar('supplier_type', { length: 100 }),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const serviceCategory = mysqlTable('service_category', {
  serviceCategoryId: int('service_category_id').autoincrement().primaryKey(),
  categoryCode: varchar('category_code', { length: 100 }).notNull(),
  categoryName: varchar('category_name', { length: 255 }).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const service = mysqlTable('service', {
  serviceId: int('service_id').autoincrement().primaryKey(),
  serviceCategoryId: int('service_category_id'),
  serviceName: varchar('service_name', { length: 255 }).notNull(),
  serviceDescription: text('service_description'),
  serviceOwnerTeamId: int('service_owner_team_id'),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

// ── User Account — login identity, owns a team role ────────────────────────────
export const userAccount = mysqlTable('user_account', {
  userAccountId: int('user_account_id').autoincrement().primaryKey(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  emailAddress: varchar('email_address', { length: 255 }).notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  internalTeamId: int('internal_team_id'),
  teamRoleId: int('team_role_id'),   // role within the team
  isAdmin: tinyint('is_admin').default(0).notNull(),
  // Audit only: when the password last changed (UTC).
  passwordChangedAt: datetime('password_changed_UTC', { fsp: 3 }),
  // Bumped with every password change; a token must carry the current value.
  tokenVersion: int('token_version').default(0).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const agreement = mysqlTable('agreement', {
  agreementId: int('agreement_id').autoincrement().primaryKey(),
  agreementTypeId: int('agreement_type_id').notNull(),
  agreementCode: varchar('agreement_code', { length: 100 }).notNull(),
  agreementTitle: varchar('agreement_title', { length: 255 }).notNull(),
  clientId: int('client_id'),
  owningTeamId: int('owning_team_id'),
  currentVersionId: int('current_version_id'),
  createdByUserId: int('created_by_user_id').notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

// ── Agreement Version — ownership is now team-based ────────────────────────────
export const agreementVersion = mysqlTable('agreement_version', {
  agreementVersionId: int('agreement_version_id').autoincrement().primaryKey(),
  agreementId: int('agreement_id').notNull(),
  versionNumber: int('version_number').notNull(),
  agreementStatusId: int('agreement_status_id').notNull(),
  versionTitle: varchar('version_title', { length: 255 }).notNull(),
  summaryOfChanges: text('summary_of_changes'),
  documentBody: longtext('document_body'),
  documentFormatId: int('document_format_id').notNull(),
  effectiveFrom: date('effective_from_UTC', { mode: 'string' }),
  effectiveTo: date('effective_to_UTC', { mode: 'string' }),
  reviewDueDate: date('review_due_date_UTC', { mode: 'string' }),
  approvalDate: datetime('approval_date_UTC'),
  approvedByTeamId: int('approved_by_team_id'),   // was approved_by_user_id
  supersedesVersionId: int('supersedes_version_id'),
  ownerTeamId: int('owner_team_id'),               // was owner_user_id
  isCurrent: tinyint('is_current').default(0).notNull(),
  createdByUserId: int('created_by_user_id').notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const agreementService = mysqlTable('agreement_service', {
  agreementVersionId: int('agreement_version_id').notNull(),
  serviceId: int('service_id').notNull(),
})

export const agreementParty = mysqlTable('agreement_party', {
  agreementPartyId: int('agreement_party_id').autoincrement().primaryKey(),
  agreementVersionId: int('agreement_version_id').notNull(),
  partyType: varchar('party_type', { length: 30 }).notNull(),
  roleLabel: varchar('role_label', { length: 100 }).notNull(),
  clientId: int('client_id'),
  internalTeamId: int('internal_team_id'),
  supplierId: int('supplier_id'),
  notes: text('notes'),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

// ── Agreement RACI — teams only, no user assignments ──────────────────────────
export const agreementRaci = mysqlTable('agreement_raci', {
  agreementRaciId: int('agreement_raci_id').autoincrement().primaryKey(),
  agreementVersionId: int('agreement_version_id').notNull(),
  raciRoleId: int('raci_role_id').notNull(),
  internalTeamId: int('internal_team_id'),
  clientId: int('client_id'),
  supplierId: int('supplier_id'),
  notes: text('notes'),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const agreementApproval = mysqlTable('agreement_approval', {
  agreementApprovalId: int('agreement_approval_id').autoincrement().primaryKey(),
  agreementVersionId: int('agreement_version_id').notNull(),
  approverUserId: int('approver_user_id').notNull(),   // kept: audit who clicked approve
  approvalStatusId: int('approval_status_id').notNull(),
  approvalComment: text('approval_comment'),
  actionedAt: datetime('actioned_at_UTC'),
  voidedAt: datetime('voided_at_UTC'),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

// ── Review Schedule — ownership is now team-based ─────────────────────────────
export const agreementReviewSchedule = mysqlTable('agreement_review_schedule', {
  agreementReviewScheduleId: int('agreement_review_schedule_id').autoincrement().primaryKey(),
  agreementId: int('agreement_id').notNull(),
  reviewFrequencyMonths: int('review_frequency_months').notNull(),
  nextReviewDate: date('next_review_date_UTC', { mode: 'string' }).notNull(),
  reviewOwnerTeamId: int('review_owner_team_id'),    // was review_owner_user_id
  isActive: tinyint('is_active').default(1).notNull(),
  lastReviewedDate: date('last_reviewed_date_UTC', { mode: 'string' }),
  reviewAnchorDay: tinyint('review_anchor_day'),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const agreementAttachment = mysqlTable('agreement_attachment', {
  agreementAttachmentId: int('agreement_attachment_id').autoincrement().primaryKey(),
  agreementVersionId: int('agreement_version_id').notNull(),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  filePath: varchar('file_path', { length: 1000 }).notNull(),
  /** The type sniffed from the file's bytes (never the client's claim). */
  mimeType: varchar('mime_type', { length: 255 }),
  sizeBytes: bigint('size_bytes', { mode: 'number', unsigned: true }),
  /** Hex SHA-256 of the content; also its storage name on the attachments volume. */
  sha256: varchar('sha256', { length: 64 }),
  uploadedByUserId: int('uploaded_by_user_id').notNull(),
  uploadedAt: datetime('uploaded_at_UTC').default(utcNow).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
})

export const auditLog = mysqlTable('audit_log', {
  auditLogId: bigint('audit_log_id', { mode: 'number' }).autoincrement().primaryKey(),
  entityType: varchar('entity_type', { length: 100 }).notNull(),
  entityId: bigint('entity_id', { mode: 'number' }).notNull(),
  actionType: varchar('action_type', { length: 50 }).notNull(),
  oldData: json('old_data'),
  newData: json('new_data'),
  changedByUserId: int('changed_by_user_id'),
  changedAt: datetime('changed_at_UTC').default(utcNow).notNull(),
})

// ── Measure lookup tables ─────────────────────────────────────────────────────

export const measureCategory = mysqlTable('measure_category', {
  measureCategoryId: int('measure_category_id').autoincrement().primaryKey(),
  categoryCode: varchar('category_code', { length: 100 }).notNull(),
  categoryName: varchar('category_name', { length: 255 }).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const measurementUnit = mysqlTable('measurement_unit', {
  measurementUnitId: int('measurement_unit_id').autoincrement().primaryKey(),
  unitCode: varchar('unit_code', { length: 50 }).notNull(),
  unitName: varchar('unit_name', { length: 100 }).notNull(),
  unitSymbol: varchar('unit_symbol', { length: 20 }),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

export const measurementFrequency = mysqlTable('measurement_frequency', {
  measurementFrequencyId: int('measurement_frequency_id').autoincrement().primaryKey(),
  frequencyCode: varchar('frequency_code', { length: 50 }).notNull(),
  frequencyName: varchar('frequency_name', { length: 100 }).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
})

// ── Measures per agreement version ───────────────────────────────────────────

export const agreementMeasure = mysqlTable('agreement_measure', {
  agreementMeasureId: int('agreement_measure_id').autoincrement().primaryKey(),
  agreementVersionId: int('agreement_version_id').notNull(),
  measureCategoryId: int('measure_category_id'),
  measureName: varchar('measure_name', { length: 255 }).notNull(),
  measureDescription: text('measure_description'),
  measurementUnitId: int('measurement_unit_id'),
  targetValue: decimal('target_value', { precision: 18, scale: 4 }),
  thresholdValue: decimal('threshold_value', { precision: 18, scale: 4 }),
  /** null = automatic (from the threshold's side of the target), 1 = higher is better, 0 = lower is better. */
  higherIsBetter: tinyint('higher_is_better'),
  formula: longtext('formula'),
  measurementSource: text('measurement_source'),
  measurementFrequencyId: int('measurement_frequency_id'),
  reportingPeriod: varchar('reporting_period', { length: 100 }),
  sortOrder: int('sort_order').default(0).notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  updatedAt: datetime('updated_at_UTC').default(utcNow).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
})

// ── Measure RACI — teams only, no user assignments ────────────────────────────
export const agreementMeasureRaci = mysqlTable('agreement_measure_raci', {
  agreementMeasureRaciId: int('agreement_measure_raci_id').autoincrement().primaryKey(),
  agreementMeasureId: int('agreement_measure_id').notNull(),
  raciRoleId: int('raci_role_id').notNull(),
  internalTeamId: int('internal_team_id'),
  clientId: int('client_id'),
  supplierId: int('supplier_id'),
  notes: text('notes'),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
})

export const agreementMeasureHistory = mysqlTable('agreement_measure_history', {
  agreementMeasureHistoryId: bigint('agreement_measure_history_id', { mode: 'number' }).autoincrement().primaryKey(),
  agreementMeasureId: int('agreement_measure_id').notNull(),
  changeType: varchar('change_type', { length: 20 }).notNull(),
  snapshot: json('snapshot').notNull(),
  changedByUserId: int('changed_by_user_id'),
  changedAt: datetime('changed_at_UTC').default(utcNow).notNull(),
})

// ── Measure results (KPI actuals) — archived, never deleted ───────────────────
export const agreementMeasureResult = mysqlTable('agreement_measure_result', {
  agreementMeasureResultId: int('agreement_measure_result_id').autoincrement().primaryKey(),
  agreementMeasureId: int('agreement_measure_id').notNull(),
  periodStart: date('period_start_UTC', { mode: 'string' }).notNull(),
  periodEnd: date('period_end_UTC', { mode: 'string' }).notNull(),
  actualValue: decimal('actual_value', { precision: 18, scale: 4 }).notNull(),
  /** MET, AT_RISK, BREACHED, or NO_TARGET (the measure has no target), set when recorded. */
  statusCode: varchar('status_code', { length: 20 }).notNull(),
  notes: varchar('notes', { length: 1000 }),
  recordedByUserId: int('recorded_by_user_id').notNull(),
  createdAt: datetime('created_at_UTC').default(utcNow).notNull(),
  archivedAt: datetime('archived_at_UTC'),
  archivedReason: varchar('archived_reason', { length: 255 }),
})
