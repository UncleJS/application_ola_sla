// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import {
  agreement,
  agreementApproval,
  agreementMeasure,
  agreementMeasureRaci,
  agreementParty,
  agreementReviewSchedule,
  agreementRaci,
  agreementService,
  agreementStatus,
  agreementType,
  agreementVersion,
  approvalStatus,
  auditLog,
  businessUnit,
  client,
  clientArea,
  documentFormat,
  internalTeam,
  measureCategory,
  measurementFrequency,
  measurementUnit,
  raciRole,
  service,
  serviceCategory,
  supplier,
  teamRole,
  userAccount,
} from '@application-ola-sla/db'
import {
  AGREEMENT_STATUSES,
  AGREEMENT_TYPES,
  APPROVAL_STATUSES,
  DOCUMENT_FORMATS,
  RACI_ROLES,
} from '@application-ola-sla/shared'
import { redactAuditForViewer } from '../audit'
import type { AuthUser } from '../auth/guard'
import { db, queryRows } from '../db/pool'
import { HttpError } from '../lib/errors'

// ── Read models ───────────────────────────────────────────────────────────────

export async function getBootstrapPayload(viewer: AuthUser) {
  const [clients, clientAreas, teams, suppliers, categories, services, users, agreements, dueReviews, pendingApprovals, audit, measureCats, measureUnits, measureFreqs, businessUnits, teamRoles] = await Promise.all([
    db.select().from(client).where(isNull(client.archivedAt)),
    db.select().from(clientArea).where(isNull(clientArea.archivedAt)),
    db.select().from(internalTeam).where(isNull(internalTeam.archivedAt)),
    db.select().from(supplier).where(isNull(supplier.archivedAt)),
    db.select().from(serviceCategory).where(isNull(serviceCategory.archivedAt)),
    db.select().from(service).where(isNull(service.archivedAt)),
    db.select({
      userAccountId: userAccount.userAccountId,
      fullName: userAccount.fullName,
      emailAddress: userAccount.emailAddress,
      internalTeamId: userAccount.internalTeamId,
      teamRoleId: userAccount.teamRoleId,
      isAdmin: userAccount.isAdmin,
    }).from(userAccount).where(isNull(userAccount.archivedAt)),
    queryRows('SELECT * FROM vw_current_agreements ORDER BY updated_at_UTC DESC'),
    queryRows('SELECT * FROM vw_due_reviews ORDER BY review_due_date ASC'),
    queryRows('SELECT * FROM vw_pending_approvals ORDER BY agreement_approval_id DESC'),
    db.select().from(auditLog).orderBy(desc(auditLog.auditLogId)).limit(50),
    db.select().from(measureCategory).where(isNull(measureCategory.archivedAt)),
    db.select().from(measurementUnit).where(isNull(measurementUnit.archivedAt)),
    db.select().from(measurementFrequency).where(isNull(measurementFrequency.archivedAt)),
    db.select().from(businessUnit).where(isNull(businessUnit.archivedAt)),
    db.select().from(teamRole),
  ])

  // Only administrators see e-mail addresses and admin flags of other users.
  const visibleUsers = viewer.isAdmin
    ? users
    : users.map((user) =>
        user.userAccountId === viewer.userAccountId
          ? user
          : { userAccountId: user.userAccountId, fullName: user.fullName, internalTeamId: user.internalTeamId, teamRoleId: user.teamRoleId })

  return {
    currentUser: viewer,
    lookups: {
      agreementTypes: AGREEMENT_TYPES,
      agreementStatuses: AGREEMENT_STATUSES,
      approvalStatuses: APPROVAL_STATUSES,
      raciRoles: RACI_ROLES,
      documentFormats: DOCUMENT_FORMATS,
    },
    masterData: {
      clients,
      clientAreas,
      businessUnits,
      internalTeams: teams,
      suppliers,
      serviceCategories: categories,
      services,
      users: visibleUsers,
      teamRoles,
      measureCategories: measureCats,
      measurementUnits: measureUnits,
      measurementFrequencies: measureFreqs,
    },
    dashboards: {
      agreements,
      dueReviews,
      pendingApprovals,
      recentAudit: redactAuditForViewer(audit, viewer),
    },
  }
}

export const measureColumns = {
  agreementMeasureId: agreementMeasure.agreementMeasureId,
  agreementVersionId: agreementMeasure.agreementVersionId,
  measureCategoryId: agreementMeasure.measureCategoryId,
  categoryName: measureCategory.categoryName,
  measureName: agreementMeasure.measureName,
  measureDescription: agreementMeasure.measureDescription,
  measurementUnitId: agreementMeasure.measurementUnitId,
  unitName: measurementUnit.unitName,
  unitSymbol: measurementUnit.unitSymbol,
  targetValue: agreementMeasure.targetValue,
  thresholdValue: agreementMeasure.thresholdValue,
  formula: agreementMeasure.formula,
  measurementSource: agreementMeasure.measurementSource,
  measurementFrequencyId: agreementMeasure.measurementFrequencyId,
  frequencyName: measurementFrequency.frequencyName,
  reportingPeriod: agreementMeasure.reportingPeriod,
  sortOrder: agreementMeasure.sortOrder,
  archivedAt: agreementMeasure.archivedAt,
  archivedReason: agreementMeasure.archivedReason,
  createdAt: agreementMeasure.createdAt,
  updatedAt: agreementMeasure.updatedAt,
}

export const measureRaciColumns = {
  agreementMeasureId: agreementMeasureRaci.agreementMeasureId,
  agreementMeasureRaciId: agreementMeasureRaci.agreementMeasureRaciId,
  roleCode: raciRole.roleCode,
  roleName: raciRole.roleName,
  internalTeamId: agreementMeasureRaci.internalTeamId,
  clientId: agreementMeasureRaci.clientId,
  supplierId: agreementMeasureRaci.supplierId,
  notes: agreementMeasureRaci.notes,
}

export async function getAgreementDetail(agreementId: number) {
  const agreementRows = await db
    .select({
      agreementId: agreement.agreementId,
      agreementCode: agreement.agreementCode,
      agreementTitle: agreement.agreementTitle,
      clientId: agreement.clientId,
      owningTeamId: agreement.owningTeamId,
      currentVersionId: agreement.currentVersionId,
      createdByUserId: agreement.createdByUserId,
      archivedAt: agreement.archivedAt,
      agreementTypeCode: agreementType.typeCode,
    })
    .from(agreement)
    .innerJoin(agreementType, eq(agreement.agreementTypeId, agreementType.agreementTypeId))
    .where(eq(agreement.agreementId, agreementId))
    .limit(1)

  const agreementRecord = agreementRows[0]
  if (!agreementRecord) {
    throw new HttpError(404, 'Agreement not found.')
  }

  const versions = await db
    .select({
      agreementVersionId: agreementVersion.agreementVersionId,
      versionNumber: agreementVersion.versionNumber,
      versionTitle: agreementVersion.versionTitle,
      summaryOfChanges: agreementVersion.summaryOfChanges,
      documentBody: agreementVersion.documentBody,
      effectiveFrom: agreementVersion.effectiveFrom,
      reviewDueDate: agreementVersion.reviewDueDate,
      approvalDate: agreementVersion.approvalDate,
      isCurrent: agreementVersion.isCurrent,
      createdAt: agreementVersion.createdAt,
      updatedAt: agreementVersion.updatedAt,
      ownerTeamId: agreementVersion.ownerTeamId,
      statusCode: agreementStatus.statusCode,
      documentFormatCode: documentFormat.formatCode,
    })
    .from(agreementVersion)
    .innerJoin(agreementStatus, eq(agreementVersion.agreementStatusId, agreementStatus.agreementStatusId))
    .innerJoin(documentFormat, eq(agreementVersion.documentFormatId, documentFormat.documentFormatId))
    .where(eq(agreementVersion.agreementId, agreementId))
    .orderBy(desc(agreementVersion.versionNumber))

  const versionIds = versions.map((item) => item.agreementVersionId)
  const hasVersions = versionIds.length > 0
  const [servicesRows, raciRows, partyRows, approvalRows, reviewSchedules, auditRows, measureRows, measureRaciRows] = await Promise.all([
    hasVersions
      ? db
          .select({
            agreementVersionId: agreementService.agreementVersionId,
            serviceId: service.serviceId,
            serviceName: service.serviceName,
          })
          .from(agreementService)
          .innerJoin(service, eq(agreementService.serviceId, service.serviceId))
          .where(inArray(agreementService.agreementVersionId, versionIds))
      : Promise.resolve([]),
    hasVersions
      ? db
          .select({
            agreementVersionId: agreementRaci.agreementVersionId,
            agreementRaciId: agreementRaci.agreementRaciId,
            roleCode: raciRole.roleCode,
            roleName: raciRole.roleName,
            internalTeamId: agreementRaci.internalTeamId,
            clientId: agreementRaci.clientId,
            supplierId: agreementRaci.supplierId,
            notes: agreementRaci.notes,
          })
          .from(agreementRaci)
          .innerJoin(raciRole, eq(agreementRaci.raciRoleId, raciRole.raciRoleId))
          .where(inArray(agreementRaci.agreementVersionId, versionIds))
      : Promise.resolve([]),
    hasVersions
      ? db.select().from(agreementParty).where(inArray(agreementParty.agreementVersionId, versionIds))
      : Promise.resolve([]),
    hasVersions
      ? db
          .select({
            agreementVersionId: agreementApproval.agreementVersionId,
            agreementApprovalId: agreementApproval.agreementApprovalId,
            approverUserId: agreementApproval.approverUserId,
            approvalComment: agreementApproval.approvalComment,
            actionedAt: agreementApproval.actionedAt,
            statusCode: approvalStatus.statusCode,
          })
          .from(agreementApproval)
          .innerJoin(approvalStatus, eq(agreementApproval.approvalStatusId, approvalStatus.approvalStatusId))
          // Voided approvals belong to an earlier review round (see audit log).
          .where(and(inArray(agreementApproval.agreementVersionId, versionIds), isNull(agreementApproval.voidedAt)))
      : Promise.resolve([]),
    db.select().from(agreementReviewSchedule).where(eq(agreementReviewSchedule.agreementId, agreementId)),
    db.select().from(auditLog).where(and(eq(auditLog.entityType, 'agreement'), eq(auditLog.entityId, agreementId))).orderBy(desc(auditLog.auditLogId)).limit(100),
    hasVersions
      ? db
          .select(measureColumns)
          .from(agreementMeasure)
          .leftJoin(measureCategory, eq(agreementMeasure.measureCategoryId, measureCategory.measureCategoryId))
          .leftJoin(measurementUnit, eq(agreementMeasure.measurementUnitId, measurementUnit.measurementUnitId))
          .leftJoin(measurementFrequency, eq(agreementMeasure.measurementFrequencyId, measurementFrequency.measurementFrequencyId))
          .where(and(inArray(agreementMeasure.agreementVersionId, versionIds), isNull(agreementMeasure.archivedAt)))
          .orderBy(agreementMeasure.sortOrder, agreementMeasure.agreementMeasureId)
      : Promise.resolve([]),
    hasVersions
      ? db
          .select(measureRaciColumns)
          .from(agreementMeasureRaci)
          .innerJoin(raciRole, eq(agreementMeasureRaci.raciRoleId, raciRole.raciRoleId))
          .innerJoin(agreementMeasure, eq(agreementMeasureRaci.agreementMeasureId, agreementMeasure.agreementMeasureId))
          .where(and(inArray(agreementMeasure.agreementVersionId, versionIds), isNull(agreementMeasure.archivedAt)))
      : Promise.resolve([]),
  ])

  return {
    agreement: agreementRecord,
    versions: versions.map((version) => ({
      ...version,
      services: servicesRows.filter((item) => item.agreementVersionId === version.agreementVersionId),
      raciAssignments: raciRows.filter((item) => item.agreementVersionId === version.agreementVersionId),
      parties: partyRows.filter((item) => item.agreementVersionId === version.agreementVersionId),
      approvals: approvalRows.filter((item) => item.agreementVersionId === version.agreementVersionId),
      measures: measureRows
        .filter((item) => item.agreementVersionId === version.agreementVersionId)
        .map((measure) => ({
          ...measure,
          raciAssignments: measureRaciRows.filter((raci) => raci.agreementMeasureId === measure.agreementMeasureId),
        })),
    })),
    reviewSchedules,
    audit: auditRows,
  }
}
