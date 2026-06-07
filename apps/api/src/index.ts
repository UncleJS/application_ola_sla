import { swagger } from '@elysiajs/swagger'
import { cors } from '@elysiajs/cors'
import { jwt } from '@elysiajs/jwt'
import { Elysia, t } from 'elysia'
import { drizzle } from 'drizzle-orm/mysql2'
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import mysql from 'mysql2'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import YAML from 'yaml'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import type { PoolConnection } from 'mysql2/promise'
import {
  agreement,
  agreementApproval,
  agreementMeasure,
  agreementMeasureHistory,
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
  migrationStatements,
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

/** Business-logic error that carries its own HTTP status code. */
class HttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message)
    this.name = 'HttpError'
  }
}

/** Convert any caught error to a typed { error } JSON response and set the status. */
function toHttpResponse(err: unknown, set: { status?: unknown }): { error: string } {
  if (err instanceof HttpError) {
    set.status = err.statusCode
    return { error: err.message }
  }
  set.status = 500
  return { error: (err as Error).message ?? 'An unexpected error occurred' }
}

const API_PORT = Number(process.env.API_PORT ?? 10201)

// Fail fast: refuse to start without a real signing secret — a hardcoded
// fallback would make every token forgeable.
const JWT_SECRET = process.env.JWT_SECRET
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required. Set it in the repo-local .env file.')
}

/** Parse a duration like "8h", "30m", "7d", or plain seconds into seconds. */
function parseDurationSeconds(value: string): number {
  const match = value.trim().match(/^(\d+)\s*([smhd]?)$/i)
  if (!match) {
    throw new Error(`Invalid JWT_EXPIRES_IN value "${value}" — use e.g. "8h", "30m", "7d", or seconds.`)
  }
  const amount = Number(match[1])
  const unit = match[2].toLowerCase()
  const multiplier = unit === 'd' ? 86400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1
  return amount * multiplier
}

const JWT_EXPIRES_IN_SECONDS = parseDurationSeconds(process.env.JWT_EXPIRES_IN ?? '8h')

const openApiPath = resolve(import.meta.dir, '../openapi.yaml')
const openApiText = readFileSync(openApiPath, 'utf8')
const openApiDocument = YAML.parse(openApiText)

const rawPool = mysql.createPool({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'agreement_app',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'agreement_repository',
  timezone: 'Z',
  connectionLimit: 10,
})

const pool = rawPool.promise()

const db = drizzle(pool, { mode: 'default' })

type AuthUser = {
  userAccountId: number
  fullName: string
  emailAddress: string
  isAdmin: boolean
}

function extractInsertId(result: unknown) {
  if (Array.isArray(result)) {
    return Number((result[0] as ResultSetHeader | undefined)?.insertId ?? 0)
  }
  return Number((result as ResultSetHeader | undefined)?.insertId ?? 0)
}

async function hashPassword(value: string) {
  const digest = await Bun.password.hash(value)
  return digest
}

async function verifyPassword(password: string, hash: string) {
  return Bun.password.verify(password, hash)
}

function nowUtcIso() {
  return new Date().toISOString()
}

/** Convert a string to a URL-safe slug */
function toSlug(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90) // leave room for -N suffix
}

/** Generate a unique clientCode based on client name, with collision handling */
async function generateClientCode(clientName: string, excludeClientId?: number): Promise<string> {
  const base = toSlug(clientName) || `client-${Date.now()}`

  const existing = await db
    .select({ clientId: client.clientId, clientCode: client.clientCode })
    .from(client)
    .where(isNull(client.archivedAt))

  const usedCodes = new Set(
    existing
      .filter((r) => excludeClientId === undefined || r.clientId !== excludeClientId)
      .map((r) => r.clientCode),
  )

  if (!usedCodes.has(base)) return base
  let n = 2
  while (usedCodes.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/** Generate a unique buCode based on BU name, with collision handling */
async function generateBuCode(buName: string, excludeBuId?: number): Promise<string> {
  const base = toSlug(buName) || `bu-${Date.now()}`

  const existing = await db
    .select({ buId: businessUnit.buId, buCode: businessUnit.buCode })
    .from(businessUnit)
    .where(isNull(businessUnit.archivedAt))

  const usedCodes = new Set(
    existing
      .filter((r) => excludeBuId === undefined || r.buId !== excludeBuId)
      .map((r) => r.buCode),
  )

  if (!usedCodes.has(base)) return base
  let n = 2
  while (usedCodes.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/** Generate a unique supplierCode based on supplier name, with collision handling */
async function generateSupplierCode(supplierName: string, excludeSupplierId?: number): Promise<string> {
  const base = toSlug(supplierName) || `supplier-${Date.now()}`

  const existing = await db
    .select({ supplierId: supplier.supplierId, supplierCode: supplier.supplierCode })
    .from(supplier)
    .where(isNull(supplier.archivedAt))

  const usedCodes = new Set(
    existing
      .filter((r) => excludeSupplierId === undefined || r.supplierId !== excludeSupplierId)
      .map((r) => r.supplierCode),
  )

  if (!usedCodes.has(base)) return base
  let n = 2
  while (usedCodes.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

async function getLookupIds() {
  const [types, statuses, approvals, raciRoles, formats] = await Promise.all([
    db.select().from(agreementType),
    db.select().from(agreementStatus),
    db.select().from(approvalStatus),
    db.select().from(raciRole),
    db.select().from(documentFormat),
  ])

  return {
    agreementTypes: Object.fromEntries(types.map((item) => [item.typeCode, item.agreementTypeId])),
    agreementStatuses: Object.fromEntries(statuses.map((item) => [item.statusCode, item.agreementStatusId])),
    approvalStatuses: Object.fromEntries(approvals.map((item) => [item.statusCode, item.approvalStatusId])),
    raciRoles: Object.fromEntries(raciRoles.map((item) => [item.roleCode, item.raciRoleId])),
    documentFormats: Object.fromEntries(formats.map((item) => [item.formatCode, item.documentFormatId])),
  }
}

async function writeAudit(entityType: string, entityId: number, actionType: string, userId: number | null, oldData: unknown, newData: unknown) {
  await db.insert(auditLog).values({
    entityType,
    entityId,
    actionType,
    changedByUserId: userId,
    oldData: oldData as never,
    newData: newData as never,
    changedAt: sql`UTC_TIMESTAMP()`,
  })
}

async function ensureSeedAdmin() {
  const existing = await db
    .select()
    .from(userAccount)
    .where(eq(userAccount.emailAddress, process.env.ADMIN_EMAIL ?? 'admin@example.local'))
    .limit(1)

  if (existing.length > 0) return existing[0]

  // Fail fast: never seed an admin account with a hardcoded fallback password.
  const adminPassword = process.env.ADMIN_PASSWORD
  if (!adminPassword) {
    throw new Error('ADMIN_PASSWORD environment variable is required to seed the initial admin account. Set it in the repo-local .env file.')
  }

  const passwordHash = await hashPassword(adminPassword)
  const result = await db.insert(userAccount).values({
    fullName: process.env.ADMIN_FULL_NAME ?? 'Local Admin',
    emailAddress: process.env.ADMIN_EMAIL ?? 'admin@example.local',
    passwordHash,
    isAdmin: 1,
  })

  const insertedId = extractInsertId(result)
  await writeAudit('user_account', insertedId, 'CREATE', insertedId, null, {
    fullName: process.env.ADMIN_FULL_NAME ?? 'Local Admin',
    emailAddress: process.env.ADMIN_EMAIL ?? 'admin@example.local',
    isAdmin: true,
  })

  const created = await db.select().from(userAccount).where(eq(userAccount.userAccountId, insertedId)).limit(1)
  return created[0]
}

async function columnExists(table: string, column: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
    [table, column],
  )
  return rows.length > 0
}

async function initializeDatabase() {
  for (const step of migrationStatements) {
    const statement = typeof step === 'string' ? step : step.sql

    if (typeof step !== 'string') {
      // Guarded evolution step: only runs while the legacy column still exists.
      if (step.onlyIfColumnExists) {
        const { table, column } = step.onlyIfColumnExists
        if (!(await columnExists(table, column))) continue
      }
      // Skipped when the probe finds offending rows (e.g. duplicates that
      // would break a new unique index) — resolve the data manually first.
      if (step.skipIfRowsExist) {
        const [rows] = await pool.query<RowDataPacket[]>(step.skipIfRowsExist)
        if (rows.length > 0) {
          console.warn(`Migration step skipped (probe returned rows): ${statement.slice(0, 80)}…`)
          continue
        }
      }
    }

    try {
      await db.execute(sql.raw(statement))
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const ignorable = [
        'Duplicate key name',
        'Duplicate foreign key',
        'Duplicate key on write or update',
        'already exists',
      ].some((snippet) => message.includes(snippet))

      if (!ignorable) {
        throw error
      }
    }
  }

  await ensureSeedAdmin()
}

// Run schema migration + seed exactly once per process. A failed attempt
// clears the memo so the next call can retry instead of caching the failure.
let initializeDatabasePromise: Promise<void> | null = null
function initializeDatabaseOnce() {
  initializeDatabasePromise ??= initializeDatabase().catch((error) => {
    initializeDatabasePromise = null
    throw error
  })
  return initializeDatabasePromise
}

async function reconcileActiveVersions() {
  const lookups = await getLookupIds()
  const approvedStatusId = lookups.agreementStatuses.APPROVED
  const activeStatusId = lookups.agreementStatuses.ACTIVE
  const supersededStatusId = lookups.agreementStatuses.SUPERSEDED

  const eligible = await db
    .select()
    .from(agreementVersion)
    .where(and(eq(agreementVersion.agreementStatusId, approvedStatusId), sql`${agreementVersion.effectiveFrom} IS NOT NULL`, sql`${agreementVersion.effectiveFrom} <= CURRENT_DATE()`))

  for (const candidate of eligible) {
    const currentVersions = await db
      .select()
      .from(agreementVersion)
      .where(and(eq(agreementVersion.agreementId, candidate.agreementId), eq(agreementVersion.isCurrent, 1)))

    const current = currentVersions[0]
    if (current && current.agreementVersionId === candidate.agreementVersionId && current.agreementStatusId === activeStatusId) {
      continue
    }

    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()

      if (current && current.agreementVersionId !== candidate.agreementVersionId) {
        await connection.execute(
          'UPDATE agreement_version SET agreement_status_id = ?, is_current = 0, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
          [supersededStatusId, current.agreementVersionId],
        )
      }

      await connection.execute(
        'UPDATE agreement_version SET agreement_status_id = ?, is_current = 1, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
        [activeStatusId, candidate.agreementVersionId],
      )

      await connection.execute(
        'UPDATE agreement SET current_version_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_id = ?',
        [candidate.agreementVersionId, candidate.agreementId],
      )

      await connection.commit()
    } catch (error) {
      await connection.rollback()
      throw error
    } finally {
      connection.release()
    }
  }
}

type RaciAssignmentInput = {
  roleCode: string
  internalTeamId?: number | null
  clientId?: number | null
  supplierId?: number | null
  notes?: string | null
}

type PartyLinkInput = {
  partyType?: string | null
  roleLabel?: string | null
  clientId?: number | null
  internalTeamId?: number | null
  supplierId?: number | null
  notes?: string | null
}

function requireExactlyOneAccountable(assignments: RaciAssignmentInput[]) {
  const accountableCount = assignments.filter((entry) => entry.roleCode === 'A').length
  if (accountableCount !== 1) {
    throw new HttpError(422, 'Exactly one Accountable assignment is required.')
  }
}

function ensureAssignableTarget(entry: RaciAssignmentInput) {
  const hasTarget = entry.internalTeamId != null || entry.clientId != null || entry.supplierId != null
  if (!hasTarget) {
    throw new HttpError(422, 'Each RACI assignment must target a team, client, or supplier.')
  }
}

async function authenticateToken(authHeader: string | null | undefined, jwtPlugin: { verify: (token?: string) => Promise<false | Record<string, unknown>> }) {
  if (!authHeader?.startsWith('Bearer ')) {
    return null
  }

  const token = authHeader.slice('Bearer '.length)
  const payload = await jwtPlugin.verify(token)
  if (!payload || typeof payload !== 'object') {
    return null
  }
  return payload as unknown as AuthUser
}

async function queryRows<T extends RowDataPacket[]>(statement: string) {
  const [rows] = await pool.query<T>(statement)
  return rows
}

async function getBootstrapPayload() {
  await reconcileActiveVersions()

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

  return {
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
      users,
      teamRoles,
      measureCategories: measureCats,
      measurementUnits: measureUnits,
      measurementFrequencies: measureFreqs,
    },
    dashboards: {
      agreements,
      dueReviews,
      pendingApprovals,
      recentAudit: audit,
    },
  }
}

async function getAgreementDetail(agreementId: number) {
  await reconcileActiveVersions()

  const agreementRows = await db
    .select({
      agreementId: agreement.agreementId,
      agreementCode: agreement.agreementCode,
      agreementTitle: agreement.agreementTitle,
      clientId: agreement.clientId,
      owningTeamId: agreement.owningTeamId,
      currentVersionId: agreement.currentVersionId,
      agreementTypeCode: agreementType.typeCode,
    })
    .from(agreement)
    .innerJoin(agreementType, eq(agreement.agreementTypeId, agreementType.agreementTypeId))
    .where(eq(agreement.agreementId, agreementId))
    .limit(1)

  const agreementRecord = agreementRows[0]
  if (!agreementRecord) {
    throw new HttpError(404, 'Agreement not found')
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
  const [servicesRows, raciRows, partyRows, approvalRows, reviewSchedules, auditRows, measureRows, measureRaciRows] = await Promise.all([
    versionIds.length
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
    versionIds.length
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
    versionIds.length
      ? db.select().from(agreementParty).where(inArray(agreementParty.agreementVersionId, versionIds))
      : Promise.resolve([]),
    versionIds.length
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
          .where(inArray(agreementApproval.agreementVersionId, versionIds))
      : Promise.resolve([]),
    db.select().from(agreementReviewSchedule).where(eq(agreementReviewSchedule.agreementId, agreementId)),
    db.select().from(auditLog).where(and(eq(auditLog.entityType, 'agreement'), eq(auditLog.entityId, agreementId))).orderBy(desc(auditLog.auditLogId)).limit(100),
    versionIds.length
      ? db
          .select({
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
            createdAt: agreementMeasure.createdAt,
            updatedAt: agreementMeasure.updatedAt,
          })
          .from(agreementMeasure)
          .leftJoin(measureCategory, eq(agreementMeasure.measureCategoryId, measureCategory.measureCategoryId))
          .leftJoin(measurementUnit, eq(agreementMeasure.measurementUnitId, measurementUnit.measurementUnitId))
          .leftJoin(measurementFrequency, eq(agreementMeasure.measurementFrequencyId, measurementFrequency.measurementFrequencyId))
          .where(inArray(agreementMeasure.agreementVersionId, versionIds))
          .orderBy(agreementMeasure.sortOrder, agreementMeasure.agreementMeasureId)
      : Promise.resolve([]),
    versionIds.length
      ? db
          .select({
            agreementMeasureId: agreementMeasureRaci.agreementMeasureId,
            agreementMeasureRaciId: agreementMeasureRaci.agreementMeasureRaciId,
            roleCode: raciRole.roleCode,
            roleName: raciRole.roleName,
            internalTeamId: agreementMeasureRaci.internalTeamId,
            clientId: agreementMeasureRaci.clientId,
            supplierId: agreementMeasureRaci.supplierId,
            notes: agreementMeasureRaci.notes,
          })
          .from(agreementMeasureRaci)
          .innerJoin(raciRole, eq(agreementMeasureRaci.raciRoleId, raciRole.raciRoleId))
          .innerJoin(agreementMeasure, eq(agreementMeasureRaci.agreementMeasureId, agreementMeasure.agreementMeasureId))
          .where(inArray(agreementMeasure.agreementVersionId, versionIds))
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

async function ensureEditableVersion(versionId: number) {
  const result = await db
    .select({
      agreementVersionId: agreementVersion.agreementVersionId,
      agreementId: agreementVersion.agreementId,
      versionNumber: agreementVersion.versionNumber,
      agreementStatusId: agreementVersion.agreementStatusId,
      statusCode: agreementStatus.statusCode,
    })
    .from(agreementVersion)
    .innerJoin(agreementStatus, eq(agreementVersion.agreementStatusId, agreementStatus.agreementStatusId))
    .where(eq(agreementVersion.agreementVersionId, versionId))
    .limit(1)

  const version = result[0]
  if (!version) {
    throw new HttpError(404, 'Agreement version not found')
  }

  if (!['DRAFT', 'UNDER_REVIEW', 'REJECTED'].includes(version.statusCode)) {
    throw new HttpError(409, 'Approved, active, retired, and superseded versions are immutable.')
  }

  return version
}

async function replaceVersionServices(connection: PoolConnection, agreementVersionId: number, serviceIds: number[] | undefined) {
  await connection.execute('DELETE FROM agreement_service WHERE agreement_version_id = ?', [agreementVersionId])
  if (!serviceIds || serviceIds.length === 0) return
  for (const serviceId of serviceIds) {
    await connection.execute('INSERT INTO agreement_service (agreement_version_id, service_id) VALUES (?, ?)', [agreementVersionId, serviceId])
  }
}

async function replaceVersionParties(connection: PoolConnection, agreementVersionId: number, partyLinks: PartyLinkInput[] | undefined) {
  await connection.execute('DELETE FROM agreement_party WHERE agreement_version_id = ?', [agreementVersionId])
  if (!partyLinks || partyLinks.length === 0) return
  for (const party of partyLinks) {
    await connection.execute(
      `INSERT INTO agreement_party
        (agreement_version_id, party_type, role_label, client_id, internal_team_id, supplier_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        agreementVersionId,
        party.partyType ?? null,
        party.roleLabel ?? null,
        party.clientId ?? null,
        party.internalTeamId ?? null,
        party.supplierId ?? null,
        party.notes ?? null,
      ],
    )
  }
}

async function replaceVersionRaci(connection: PoolConnection, agreementVersionId: number, assignments: RaciAssignmentInput[], lookups: Awaited<ReturnType<typeof getLookupIds>>) {
  requireExactlyOneAccountable(assignments)
  await connection.execute('DELETE FROM agreement_raci WHERE agreement_version_id = ?', [agreementVersionId])

  for (const assignment of assignments) {
    ensureAssignableTarget(assignment)
    await connection.execute(
      `INSERT INTO agreement_raci
        (agreement_version_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        agreementVersionId,
        lookups.raciRoles[String(assignment.roleCode)],
        assignment.internalTeamId ?? null,
        assignment.clientId ?? null,
        assignment.supplierId ?? null,
        assignment.notes ?? null,
      ],
    )
  }
}

async function replaceMeasureRaci(connection: PoolConnection, measureId: number, assignments: RaciAssignmentInput[], lookups: Awaited<ReturnType<typeof getLookupIds>>) {
  requireExactlyOneAccountable(assignments)
  await connection.execute('DELETE FROM agreement_measure_raci WHERE agreement_measure_id = ?', [measureId])

  for (const assignment of assignments) {
    ensureAssignableTarget(assignment)
    await connection.execute(
      `INSERT INTO agreement_measure_raci
        (agreement_measure_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        measureId,
        lookups.raciRoles[String(assignment.roleCode)],
        assignment.internalTeamId ?? null,
        assignment.clientId ?? null,
        assignment.supplierId ?? null,
        assignment.notes ?? null,
      ],
    )
  }
}

/**
 * Shared restore flow: 404 when the row is missing, 409 when it is not
 * archived, 409 when un-archiving would collide with an active row holding
 * the same unique code/name (the *_active generated-column unique index).
 */
async function restoreMasterRow(
  fetchRow: () => Promise<{ archivedAt: Date | string | null } | undefined>,
  applyRestore: () => Promise<unknown>,
  entityType: string,
  id: number,
  userId: number | null,
) {
  const old = await fetchRow()
  if (!old) throw new HttpError(404, 'Not found')
  if (old.archivedAt === null) throw new HttpError(409, 'Record is not archived.')
  try {
    await applyRestore()
  } catch (error) {
    if (error instanceof Error && error.message.includes('Duplicate entry')) {
      throw new HttpError(409, 'Cannot restore: an active record with the same unique code/name already exists.')
    }
    throw error
  }
  await writeAudit(entityType, id, 'RESTORE', userId, old, null)
  return { ok: true }
}

async function writeMeasureHistory(measureId: number, changeType: string, snapshot: unknown, userId: number | null) {
  await db.insert(agreementMeasureHistory).values({
    agreementMeasureId: measureId,
    changeType,
    snapshot: snapshot as never,
    changedByUserId: userId,
    changedAt: sql`UTC_TIMESTAMP()`,
  })
}

// Pin CORS to the web app's origin instead of reflecting any caller.
const WEB_PORT = Number(process.env.WEB_PORT ?? 10200)
const ALLOWED_ORIGINS = [`http://127.0.0.1:${WEB_PORT}`, `http://localhost:${WEB_PORT}`]

const app = new Elysia()
  .use(cors({ origin: ALLOWED_ORIGINS, credentials: false }))
  .use(
    jwt({
      name: 'jwt',
      secret: JWT_SECRET,
    }),
  )
  .use(
    swagger({
      path: '/docs',
      documentation: {
        info: {
          title: 'Agreement Management Repository API',
          version: '0.2.0',
          description: 'Spec-first governance API for SLA and OLA agreements.',
        },
        tags: [
          { name: 'Auth' },
          { name: 'Bootstrap' },
          { name: 'Master Data' },
          { name: 'Agreements' },
          { name: 'Measures' },
          { name: 'Dashboard' },
          { name: 'Audit' },
        ],
      },
    }),
  )
  .decorate('db', db)
  .decorate('pool', pool)
  .state('openApiText', openApiText)
  .derive(async ({ headers, jwt }) => {
    const authUser = await authenticateToken(headers.authorization, jwt)
    return { authUser }
  })
  .onBeforeHandle(({ path, request, authUser, set }) => {
    if (path === '/health' || path === '/auth/login' || path === '/openapi.json' || path.startsWith('/docs')) {
      return
    }
    if (!authUser) {
      set.status = 401
      return { error: 'Unauthorized' }
    }
    // Master-data mutations (create / update / archive / restore) are admin-only.
    // Reads remain available to every authenticated user.
    if (path.startsWith('/master/') && request.method !== 'GET' && !authUser.isAdmin) {
      set.status = 403
      return { error: 'Admin privileges are required to modify master data.' }
    }
  })
  .get('/health', async () => {
    // Cheap connectivity probe — migrations run once at startup, never here.
    await pool.query('SELECT 1')
    return { ok: true, timestamp: nowUtcIso() }
  })
  .get('/openapi.json', () => openApiDocument)
  .post(
    '/auth/login',
    async ({ body, jwt, set }) => {
      const existing = await db
        .select()
        .from(userAccount)
        .where(and(eq(userAccount.emailAddress, body.emailAddress), isNull(userAccount.archivedAt)))
        .limit(1)

      const user = existing[0]
      if (!user) {
        set.status = 401
        return { error: 'Invalid credentials' }
      }

      const valid = await verifyPassword(body.password, user.passwordHash)
      if (!valid) {
        set.status = 401
        return { error: 'Invalid credentials' }
      }

      const token = await jwt.sign({
        userAccountId: user.userAccountId,
        fullName: user.fullName,
        emailAddress: user.emailAddress,
        isAdmin: user.isAdmin === 1,
        // Standard JWT expiry claim — verified automatically on every request.
        exp: Math.floor(Date.now() / 1000) + JWT_EXPIRES_IN_SECONDS,
      })

      return {
        token,
        user: {
          userAccountId: user.userAccountId,
          fullName: user.fullName,
          emailAddress: user.emailAddress,
          isAdmin: user.isAdmin === 1,
        },
      }
    },
    {
      body: t.Object({
        emailAddress: t.String({ maxLength: 255 }),
        password: t.String(),
      }),
    },
  )
  .get('/auth/me', ({ authUser }) => ({ user: authUser }))
  .get('/bootstrap', async () => getBootstrapPayload())
  .post(
    '/master/clients',
    async ({ body, authUser, set }) => {
      const clientCode = await generateClientCode(body.clientName)
      const result = await db.insert(client).values({
        clientName: body.clientName,
        clientType: body.clientType ?? null,
        clientCode,
      })
      const clientId = extractInsertId(result)
      await writeAudit('client', clientId, 'CREATE', authUser?.userAccountId ?? null, null, { ...body, clientCode })
      set.status = 201
      return { clientId }
    },
    {
      body: t.Object({
        clientName: t.String({ maxLength: 255 }),
        clientType: t.Optional(t.Nullable(t.String())),
      }),
    },
  )
  .post(
    '/master/client-areas',
    async ({ body, authUser, set }) => {
      const result = await db.insert(clientArea).values({
        clientId: body.clientId,
        areaName: body.areaName,
        areaType: body.areaType ?? null,
      })
      const clientAreaId = extractInsertId(result)
      await writeAudit('client_area', clientAreaId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { clientAreaId }
    },
    {
      body: t.Object({
        clientId: t.Numeric(),
        areaName: t.String({ maxLength: 255 }),
        areaType: t.Optional(t.Nullable(t.String())),
      }),
    },
  )
  .post(
    '/master/teams',
    async ({ body, authUser, set }) => {
      const result = await db.insert(internalTeam).values({
        teamName: body.teamName,
        description: body.description ?? null,
        buId: body.buId ?? null,
      })
      const internalTeamId = extractInsertId(result)
      await writeAudit('internal_team', internalTeamId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { internalTeamId }
    },
    {
      body: t.Object({
        teamName: t.String({ maxLength: 255 }),
        description: t.Optional(t.Nullable(t.String())),
        buId: t.Optional(t.Nullable(t.Numeric())),
      }),
    },
  )
  .post(
    '/master/suppliers',
    async ({ body, authUser, set }) => {
      const supplierCode = await generateSupplierCode(body.supplierName)
      const result = await db.insert(supplier).values({
        supplierCode,
        supplierName: body.supplierName,
        supplierType: body.supplierType ?? null,
      })
      const supplierId = extractInsertId(result)
      await writeAudit('supplier', supplierId, 'CREATE', authUser?.userAccountId ?? null, null, { ...body, supplierCode })
      set.status = 201
      return { supplierId }
    },
    {
      body: t.Object({
        supplierName: t.String({ maxLength: 255 }),
        supplierType: t.Optional(t.Nullable(t.String())),
      }),
    },
  )
  .post(
    '/master/service-categories',
    async ({ body, authUser, set }) => {
      const rows = await db
        .select({ categoryCode: serviceCategory.categoryCode })
        .from(serviceCategory)
      const maxNum = rows.reduce((max, r) => {
        const m = r.categoryCode?.match(/^SC-(\d+)$/)
        return m ? Math.max(max, parseInt(m[1], 10)) : max
      }, 0)
      const categoryCode = `SC-${String(maxNum + 1).padStart(4, '0')}`
      const result = await db.insert(serviceCategory).values({
        categoryCode,
        categoryName: body.categoryName,
      })
      const serviceCategoryId = extractInsertId(result)
      await writeAudit('service_category', serviceCategoryId, 'CREATE', authUser?.userAccountId ?? null, null, { categoryCode, ...body })
      set.status = 201
      return { serviceCategoryId }
    },
    {
      body: t.Object({
        categoryName: t.String({ maxLength: 255 }),
      }),
    },
  )
  .post(
    '/master/services',
    async ({ body, authUser, set }) => {
      const result = await db.insert(service).values({
        serviceCategoryId: body.serviceCategoryId ?? null,
        serviceName: body.serviceName,
        serviceDescription: body.serviceDescription ?? null,
        serviceOwnerTeamId: body.serviceOwnerTeamId ?? null,
      })
      const serviceId = extractInsertId(result)
      await writeAudit('service', serviceId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { serviceId }
    },
    {
      body: t.Object({
        serviceCategoryId: t.Optional(t.Nullable(t.Numeric())),
        serviceName: t.String({ maxLength: 255 }),
        serviceDescription: t.Optional(t.Nullable(t.String())),
        serviceOwnerTeamId: t.Optional(t.Nullable(t.Numeric())),
      }),
    },
  )
  .post(
    '/master/users',
    async ({ body, authUser, set }) => {
      const passwordHash = await hashPassword(body.password)
      const result = await db.insert(userAccount).values({
        fullName: body.fullName,
        emailAddress: body.emailAddress,
        passwordHash,
        internalTeamId: body.internalTeamId ?? null,
        teamRoleId: body.teamRoleId ?? null,
        isAdmin: body.isAdmin ? 1 : 0,
      })
      const userAccountId = extractInsertId(result)
      await writeAudit('user_account', userAccountId, 'CREATE', authUser?.userAccountId ?? null, null, {
        ...body,
        password: undefined,
      })
      set.status = 201
      return { userAccountId }
    },
    {
      body: t.Object({
        fullName: t.String({ maxLength: 255 }),
        emailAddress: t.String({ maxLength: 255 }),
        password: t.String(),
        internalTeamId: t.Optional(t.Nullable(t.Numeric())),
        teamRoleId: t.Optional(t.Nullable(t.Numeric())),
        isAdmin: t.Optional(t.Boolean()),
      }),
    },
  )
  // ── Measure lookup master data ────────────────────────────────────────────
  .get('/master/measure-categories', async () => {
    const rows = await db.select().from(measureCategory).where(isNull(measureCategory.archivedAt))
    return { items: rows }
  })
  .post(
    '/master/measure-categories',
    async ({ body, authUser, set }) => {
      const result = await db.insert(measureCategory).values({
        categoryCode: body.categoryCode,
        categoryName: body.categoryName,
      })
      const measureCategoryId = extractInsertId(result)
      await writeAudit('measure_category', measureCategoryId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { measureCategoryId }
    },
    {
      body: t.Object({
        categoryCode: t.String({ maxLength: 100 }),
        categoryName: t.String({ maxLength: 255 }),
      }),
    },
  )
  .get('/master/measurement-units', async () => {
    const rows = await db.select().from(measurementUnit).where(isNull(measurementUnit.archivedAt))
    return { items: rows }
  })
  .post(
    '/master/measurement-units',
    async ({ body, authUser, set }) => {
      const result = await db.insert(measurementUnit).values({
        unitCode: body.unitCode,
        unitName: body.unitName,
        unitSymbol: body.unitSymbol ?? null,
      })
      const measurementUnitId = extractInsertId(result)
      await writeAudit('measurement_unit', measurementUnitId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { measurementUnitId }
    },
    {
      body: t.Object({
        unitCode: t.String({ maxLength: 50 }),
        unitName: t.String({ maxLength: 100 }),
        unitSymbol: t.Optional(t.Nullable(t.String({ maxLength: 20 }))),
      }),
    },
  )
  .get('/master/measurement-frequencies', async () => {
    const rows = await db.select().from(measurementFrequency).where(isNull(measurementFrequency.archivedAt))
    return { items: rows }
  })
  .post(
    '/master/measurement-frequencies',
    async ({ body, authUser, set }) => {
      const result = await db.insert(measurementFrequency).values({
        frequencyCode: body.frequencyCode,
        frequencyName: body.frequencyName,
      })
      const measurementFrequencyId = extractInsertId(result)
      await writeAudit('measurement_frequency', measurementFrequencyId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { measurementFrequencyId }
    },
    {
      body: t.Object({
        frequencyCode: t.String({ maxLength: 50 }),
        frequencyName: t.String({ maxLength: 100 }),
      }),
    },
  )
  // ── Master data: edit + archive ───────────────────────────────────────────

  // clients
  .put('/master/clients/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(client).where(eq(client.clientId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    const clientCode = await generateClientCode(body.clientName, id)
    await db.update(client).set({ clientName: body.clientName, clientType: body.clientType ?? null, clientCode, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(client.clientId, id))
    await writeAudit('client', id, 'UPDATE', authUser?.userAccountId ?? null, old, { ...body, clientCode })
    return { ok: true }
  }, { body: t.Object({ clientName: t.String({ maxLength: 255 }), clientType: t.Optional(t.Nullable(t.String())) }) })
  .post('/master/clients/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(client).where(eq(client.clientId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(client).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(client.clientId, id))
    await writeAudit('client', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // client-areas
  .put('/master/client-areas/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(clientArea).where(eq(clientArea.clientAreaId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(clientArea).set({ clientId: body.clientId ?? old.clientId, areaName: body.areaName, areaType: body.areaType ?? null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(clientArea.clientAreaId, id))
    await writeAudit('client_area', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ clientId: t.Optional(t.Nullable(t.Numeric())), areaName: t.String({ maxLength: 255 }), areaType: t.Optional(t.Nullable(t.String())) }) })
  .post('/master/client-areas/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(clientArea).where(eq(clientArea.clientAreaId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(clientArea).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(clientArea.clientAreaId, id))
    await writeAudit('client_area', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // teams
  .put('/master/teams/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(internalTeam).where(eq(internalTeam.internalTeamId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(internalTeam).set({ teamName: body.teamName, description: body.description ?? null, buId: body.buId ?? null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(internalTeam.internalTeamId, id))
    await writeAudit('internal_team', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ teamName: t.String({ maxLength: 255 }), description: t.Optional(t.Nullable(t.String())), buId: t.Optional(t.Nullable(t.Numeric())) }) })
  .post('/master/teams/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(internalTeam).where(eq(internalTeam.internalTeamId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(internalTeam).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(internalTeam.internalTeamId, id))
    await writeAudit('internal_team', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // suppliers
  .put('/master/suppliers/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(supplier).where(eq(supplier.supplierId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    const supplierCode = await generateSupplierCode(body.supplierName, id)
    await db.update(supplier).set({ supplierCode, supplierName: body.supplierName, supplierType: body.supplierType ?? null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(supplier.supplierId, id))
    await writeAudit('supplier', id, 'UPDATE', authUser?.userAccountId ?? null, old, { ...body, supplierCode })
    return { ok: true }
  }, { body: t.Object({ supplierName: t.String({ maxLength: 255 }), supplierType: t.Optional(t.Nullable(t.String())) }) })
  .post('/master/suppliers/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(supplier).where(eq(supplier.supplierId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(supplier).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(supplier.supplierId, id))
    await writeAudit('supplier', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // service-categories
  .put('/master/service-categories/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(serviceCategory).where(eq(serviceCategory.serviceCategoryId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(serviceCategory).set({ categoryCode: body.categoryCode, categoryName: body.categoryName, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(serviceCategory.serviceCategoryId, id))
    await writeAudit('service_category', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ categoryCode: t.String({ maxLength: 100 }), categoryName: t.String({ maxLength: 255 }) }) })
  .post('/master/service-categories/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(serviceCategory).where(eq(serviceCategory.serviceCategoryId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(serviceCategory).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(serviceCategory.serviceCategoryId, id))
    await writeAudit('service_category', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // services
  .put('/master/services/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(service).where(eq(service.serviceId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(service).set({ serviceCategoryId: body.serviceCategoryId ?? null, serviceName: body.serviceName, serviceDescription: body.serviceDescription ?? null, serviceOwnerTeamId: body.serviceOwnerTeamId ?? null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(service.serviceId, id))
    await writeAudit('service', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ serviceCategoryId: t.Optional(t.Nullable(t.Numeric())), serviceName: t.String({ maxLength: 255 }), serviceDescription: t.Optional(t.Nullable(t.String())), serviceOwnerTeamId: t.Optional(t.Nullable(t.Numeric())) }) })
  .post('/master/services/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(service).where(eq(service.serviceId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(service).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(service.serviceId, id))
    await writeAudit('service', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // users
  .put('/master/users/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(userAccount).where(eq(userAccount.userAccountId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    const updates: Record<string, unknown> = { fullName: body.fullName, emailAddress: body.emailAddress, teamRoleId: body.teamRoleId ?? null, updatedAt: sql`UTC_TIMESTAMP()` }
    if (body.password) updates.passwordHash = await hashPassword(body.password)
    await db.update(userAccount).set(updates).where(eq(userAccount.userAccountId, id))
    await writeAudit('user_account', id, 'UPDATE', authUser?.userAccountId ?? null, { fullName: old.fullName, emailAddress: old.emailAddress }, { fullName: body.fullName, emailAddress: body.emailAddress })
    return { ok: true }
  }, { body: t.Object({ fullName: t.String({ maxLength: 255 }), emailAddress: t.String({ maxLength: 255 }), password: t.Optional(t.Nullable(t.String())), teamRoleId: t.Optional(t.Nullable(t.Numeric())) }) })
  .post('/master/users/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(userAccount).where(eq(userAccount.userAccountId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(userAccount).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(userAccount.userAccountId, id))
    await writeAudit('user_account', id, 'ARCHIVE', authUser?.userAccountId ?? null, { fullName: old.fullName, emailAddress: old.emailAddress }, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // business-units
  .get('/master/business-units', async () => {
    const rows = await db.select().from(businessUnit).where(isNull(businessUnit.archivedAt))
    return { items: rows }
  })
  .post(
    '/master/business-units',
    async ({ body, authUser, set }) => {
      const buCode = await generateBuCode(body.buName)
      const result = await db.insert(businessUnit).values({
        clientId: body.clientId,
        buName: body.buName,
        buCode,
        description: body.description ?? null,
      })
      const buId = extractInsertId(result)
      await writeAudit('business_unit', buId, 'CREATE', authUser?.userAccountId ?? null, null, body)
      set.status = 201
      return { buId }
    },
    {
      body: t.Object({
        clientId: t.Numeric(),
        buName: t.String({ maxLength: 200 }),
        description: t.Optional(t.Nullable(t.String())),
      }),
    },
  )
  .put('/master/business-units/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(businessUnit).where(eq(businessUnit.buId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    const buCode = body.buName !== old.buName ? await generateBuCode(body.buName, id) : old.buCode
    await db.update(businessUnit).set({ clientId: body.clientId ?? old.clientId, buName: body.buName, buCode, description: body.description ?? null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(businessUnit.buId, id))
    await writeAudit('business_unit', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ clientId: t.Optional(t.Nullable(t.Numeric())), buName: t.String({ maxLength: 200 }), description: t.Optional(t.Nullable(t.String())) }) })
  .post('/master/business-units/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(businessUnit).where(eq(businessUnit.buId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(businessUnit).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(businessUnit.buId, id))
    await writeAudit('business_unit', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // measure-categories
  .put('/master/measure-categories/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(measureCategory).where(eq(measureCategory.measureCategoryId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(measureCategory).set({ categoryCode: body.categoryCode, categoryName: body.categoryName, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(measureCategory.measureCategoryId, id))
    await writeAudit('measure_category', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ categoryCode: t.String({ maxLength: 100 }), categoryName: t.String({ maxLength: 255 }) }) })
  .post('/master/measure-categories/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(measureCategory).where(eq(measureCategory.measureCategoryId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(measureCategory).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(measureCategory.measureCategoryId, id))
    await writeAudit('measure_category', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // measurement-units
  .put('/master/measurement-units/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(measurementUnit).where(eq(measurementUnit.measurementUnitId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(measurementUnit).set({ unitCode: body.unitCode, unitName: body.unitName, unitSymbol: body.unitSymbol ?? null, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(measurementUnit.measurementUnitId, id))
    await writeAudit('measurement_unit', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ unitCode: t.String({ maxLength: 50 }), unitName: t.String({ maxLength: 100 }), unitSymbol: t.Optional(t.Nullable(t.String({ maxLength: 20 }))) }) })
  .post('/master/measurement-units/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(measurementUnit).where(eq(measurementUnit.measurementUnitId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(measurementUnit).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(measurementUnit.measurementUnitId, id))
    await writeAudit('measurement_unit', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // measurement-frequencies
  .put('/master/measurement-frequencies/:id', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(measurementFrequency).where(eq(measurementFrequency.measurementFrequencyId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(measurementFrequency).set({ frequencyCode: body.frequencyCode, frequencyName: body.frequencyName, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(measurementFrequency.measurementFrequencyId, id))
    await writeAudit('measurement_frequency', id, 'UPDATE', authUser?.userAccountId ?? null, old, body)
    return { ok: true }
  }, { body: t.Object({ frequencyCode: t.String({ maxLength: 50 }), frequencyName: t.String({ maxLength: 100 }) }) })
  .post('/master/measurement-frequencies/:id/archive', async ({ params, body, authUser, set }) => {
    const id = Number(params.id)
    const [old] = await db.select().from(measurementFrequency).where(eq(measurementFrequency.measurementFrequencyId, id)).limit(1)
    if (!old) { set.status = 404; return { error: 'Not found' } }
    await db.update(measurementFrequency).set({ archivedAt: sql`UTC_TIMESTAMP()`, archivedReason: body.reason ?? null }).where(eq(measurementFrequency.measurementFrequencyId, id))
    await writeAudit('measurement_frequency', id, 'ARCHIVE', authUser?.userAccountId ?? null, old, null)
    return { ok: true }
  }, { body: t.Object({ reason: t.Optional(t.Nullable(t.String({ maxLength: 255 }))) }) })

  // ── Master data: archived listing + restore ──────────────────────────────
  .get('/master/archived', async () => {
    const [clients, clientAreas, businessUnits, teams, suppliers, serviceCategories, services, users, measureCats, measureUnits, measureFreqs] = await Promise.all([
      db.select().from(client).where(isNotNull(client.archivedAt)),
      db.select().from(clientArea).where(isNotNull(clientArea.archivedAt)),
      db.select().from(businessUnit).where(isNotNull(businessUnit.archivedAt)),
      db.select().from(internalTeam).where(isNotNull(internalTeam.archivedAt)),
      db.select().from(supplier).where(isNotNull(supplier.archivedAt)),
      db.select().from(serviceCategory).where(isNotNull(serviceCategory.archivedAt)),
      db.select().from(service).where(isNotNull(service.archivedAt)),
      db.select({
        userAccountId: userAccount.userAccountId,
        fullName: userAccount.fullName,
        emailAddress: userAccount.emailAddress,
        internalTeamId: userAccount.internalTeamId,
        teamRoleId: userAccount.teamRoleId,
        isAdmin: userAccount.isAdmin,
        archivedAt: userAccount.archivedAt,
        archivedReason: userAccount.archivedReason,
      }).from(userAccount).where(isNotNull(userAccount.archivedAt)),
      db.select().from(measureCategory).where(isNotNull(measureCategory.archivedAt)),
      db.select().from(measurementUnit).where(isNotNull(measurementUnit.archivedAt)),
      db.select().from(measurementFrequency).where(isNotNull(measurementFrequency.archivedAt)),
    ])

    return {
      clients,
      clientAreas,
      businessUnits,
      internalTeams: teams,
      suppliers,
      serviceCategories,
      services,
      users,
      measureCategories: measureCats,
      measurementUnits: measureUnits,
      measurementFrequencies: measureFreqs,
    }
  })
  .post('/master/clients/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(client).where(eq(client.clientId, id)).limit(1))[0],
        () => db.update(client).set({ archivedAt: null, archivedReason: null }).where(eq(client.clientId, id)),
        'client', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/client-areas/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(clientArea).where(eq(clientArea.clientAreaId, id)).limit(1))[0],
        () => db.update(clientArea).set({ archivedAt: null, archivedReason: null }).where(eq(clientArea.clientAreaId, id)),
        'client_area', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/business-units/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(businessUnit).where(eq(businessUnit.buId, id)).limit(1))[0],
        () => db.update(businessUnit).set({ archivedAt: null, archivedReason: null }).where(eq(businessUnit.buId, id)),
        'business_unit', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/teams/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(internalTeam).where(eq(internalTeam.internalTeamId, id)).limit(1))[0],
        () => db.update(internalTeam).set({ archivedAt: null, archivedReason: null }).where(eq(internalTeam.internalTeamId, id)),
        'internal_team', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/suppliers/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(supplier).where(eq(supplier.supplierId, id)).limit(1))[0],
        () => db.update(supplier).set({ archivedAt: null, archivedReason: null }).where(eq(supplier.supplierId, id)),
        'supplier', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/service-categories/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(serviceCategory).where(eq(serviceCategory.serviceCategoryId, id)).limit(1))[0],
        () => db.update(serviceCategory).set({ archivedAt: null, archivedReason: null }).where(eq(serviceCategory.serviceCategoryId, id)),
        'service_category', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/services/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(service).where(eq(service.serviceId, id)).limit(1))[0],
        () => db.update(service).set({ archivedAt: null, archivedReason: null }).where(eq(service.serviceId, id)),
        'service', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/users/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(userAccount).where(eq(userAccount.userAccountId, id)).limit(1))[0],
        () => db.update(userAccount).set({ archivedAt: null, archivedReason: null }).where(eq(userAccount.userAccountId, id)),
        'user_account', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/measure-categories/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(measureCategory).where(eq(measureCategory.measureCategoryId, id)).limit(1))[0],
        () => db.update(measureCategory).set({ archivedAt: null, archivedReason: null }).where(eq(measureCategory.measureCategoryId, id)),
        'measure_category', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/measurement-units/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(measurementUnit).where(eq(measurementUnit.measurementUnitId, id)).limit(1))[0],
        () => db.update(measurementUnit).set({ archivedAt: null, archivedReason: null }).where(eq(measurementUnit.measurementUnitId, id)),
        'measurement_unit', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })
  .post('/master/measurement-frequencies/:id/restore', async ({ params, authUser, set }) => {
    try {
      const id = Number(params.id)
      return await restoreMasterRow(
        async () => (await db.select().from(measurementFrequency).where(eq(measurementFrequency.measurementFrequencyId, id)).limit(1))[0],
        () => db.update(measurementFrequency).set({ archivedAt: null, archivedReason: null }).where(eq(measurementFrequency.measurementFrequencyId, id)),
        'measurement_frequency', id, authUser?.userAccountId ?? null,
      )
    } catch (err) { return toHttpResponse(err, set) }
  })

  // ── Agreements ────────────────────────────────────────────────────────────
  .get(
    '/agreements',
    async ({ query }) => {
      await reconcileActiveVersions()
      const limit = Math.min(Math.max(Number(query.limit ?? 500), 1), 1000)
      const offset = Math.max(Number(query.offset ?? 0), 0)
      const result = await queryRows(`SELECT * FROM vw_current_agreements ORDER BY updated_at_UTC DESC LIMIT ${limit} OFFSET ${offset}`)
      return { items: result, limit, offset }
    },
    {
      query: t.Object({
        limit: t.Optional(t.Numeric()),
        offset: t.Optional(t.Numeric()),
      }),
    },
  )
  .get(
    '/agreements/next-code',
    async ({ query, set }) => {
      const type = query.type?.toUpperCase()
      if (type !== 'SLA' && type !== 'OLA') {
        set.status = 400
        return { error: 'type must be SLA or OLA' }
      }
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT agreement_code FROM agreement WHERE agreement_code REGEXP ?`,
        [`^${type}-[0-9]+$`],
      )
      const maxNum = (rows as RowDataPacket[]).reduce((max: number, r: RowDataPacket) => {
        const m = (r.agreement_code as string)?.match(/^[A-Z]+-(\d+)$/)
        return m ? Math.max(max, parseInt(m[1], 10)) : max
      }, 0)
      return { code: `${type}-${String(maxNum + 1).padStart(4, '0')}` }
    },
    {
      query: t.Object({
        type: t.String(),
      }),
    },
  )
  .post(
    '/agreements',
    async ({ body, authUser, set }) => {
      const lookups = await getLookupIds()
      const connection = await pool.getConnection()

      try {
        await connection.beginTransaction()

        const [agreementInsert] = await connection.execute(
          `INSERT INTO agreement
            (agreement_type_id, agreement_code, agreement_title, client_id, owning_team_id, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            lookups.agreementTypes[body.agreementTypeCode],
            body.agreementCode,
            body.agreementTitle,
            body.clientId ?? null,
            body.owningTeamId ?? null,
            authUser?.userAccountId ?? null,
          ],
        )

        const agreementId = Number((agreementInsert as ResultSetHeader).insertId)

        const [versionInsert] = await connection.execute(
          `INSERT INTO agreement_version
            (agreement_id, version_number, agreement_status_id, version_title, summary_of_changes, document_body, document_format_id, effective_from, review_due_date, owner_team_id, is_current, created_by_user_id)
           VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            agreementId,
            lookups.agreementStatuses.DRAFT,
            body.versionTitle,
            body.summaryOfChanges ?? null,
            body.documentBody ?? null,
            lookups.documentFormats[body.documentFormatCode ?? 'MARKDOWN'],
            body.effectiveFrom ?? null,
            body.reviewDueDate ?? null,
            body.ownerTeamId ?? null,
            authUser?.userAccountId ?? null,
          ],
        )

        const agreementVersionId = Number((versionInsert as ResultSetHeader).insertId)
        await connection.execute('UPDATE agreement SET current_version_id = ? WHERE agreement_id = ?', [agreementVersionId, agreementId])

        await replaceVersionServices(connection, agreementVersionId, body.serviceIds)
        await replaceVersionParties(connection, agreementVersionId, body.partyLinks)
        await replaceVersionRaci(connection, agreementVersionId, body.raciAssignments ?? [], lookups)

        await connection.commit()
        await writeAudit('agreement', agreementId, 'CREATE', authUser?.userAccountId ?? null, null, {
          agreementId,
          agreementVersionId,
          ...body,
        })

        set.status = 201
        return getAgreementDetail(agreementId)
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },
    {
      body: t.Object({
        agreementTypeCode: t.Union([t.Literal('SLA'), t.Literal('OLA')]),
        agreementCode: t.String({ maxLength: 100 }),
        agreementTitle: t.String({ maxLength: 255 }),
        clientId: t.Optional(t.Nullable(t.Numeric())),
        owningTeamId: t.Optional(t.Nullable(t.Numeric())),
        versionTitle: t.String({ maxLength: 255 }),
        summaryOfChanges: t.Optional(t.Nullable(t.String())),
        documentBody: t.Optional(t.Nullable(t.String())),
        documentFormatCode: t.Optional(t.Union([t.Literal('MARKDOWN'), t.Literal('HTML'), t.Literal('TEXT')])),
        effectiveFrom: t.Optional(t.Nullable(t.String())),
        reviewDueDate: t.Optional(t.Nullable(t.String())),
        ownerTeamId: t.Optional(t.Nullable(t.Numeric())),
        serviceIds: t.Optional(t.Array(t.Numeric())),
        partyLinks: t.Optional(
          t.Array(
            t.Object({
              partyType: t.Union([t.Literal('CLIENT'), t.Literal('SUPPLIER'), t.Literal('TEAM')]),
              roleLabel: t.String({ maxLength: 100 }),
              clientId: t.Optional(t.Nullable(t.Numeric())),
              internalTeamId: t.Optional(t.Nullable(t.Numeric())),
              supplierId: t.Optional(t.Nullable(t.Numeric())),
              notes: t.Optional(t.Nullable(t.String())),
            }),
          ),
        ),
        raciAssignments: t.Array(
          t.Object({
            roleCode: t.Union([t.Literal('R'), t.Literal('A'), t.Literal('C'), t.Literal('I')]),
            internalTeamId: t.Optional(t.Nullable(t.Numeric())),
            clientId: t.Optional(t.Nullable(t.Numeric())),
            supplierId: t.Optional(t.Nullable(t.Numeric())),
            notes: t.Optional(t.Nullable(t.String())),
          }),
        ),
      }),
    },
  )
  .get('/agreements/:agreementId', async ({ params, set }) => {
    try {
      return await getAgreementDetail(Number(params.agreementId))
    } catch (error) {
      set.status = 404
      return { error: (error as Error).message }
    }
  })
  .post(
    '/agreements/:agreementId/versions',
    async ({ params, body, authUser, set }) => {
      const agreementId = Number(params.agreementId)
      const currentRows = await db
        .select()
        .from(agreementVersion)
        .where(and(eq(agreementVersion.agreementId, agreementId), eq(agreementVersion.isCurrent, 1)))
        .limit(1)

      const sourceVersionId = body.sourceVersionId ?? currentRows[0]?.agreementVersionId
      if (!sourceVersionId) {
        set.status = 404
        return { error: 'No source version found for cloning.' }
      }

      const sourceRows = await db.select().from(agreementVersion).where(eq(agreementVersion.agreementVersionId, sourceVersionId)).limit(1)
      const source = sourceRows[0]
      if (!source) {
        set.status = 404
        return { error: 'Source version not found.' }
      }

      const lookups = await getLookupIds()
      const nextVersionNumber = source.versionNumber + 1
      const connection = await pool.getConnection()
      try {
        await connection.beginTransaction()
        const [versionInsert] = await connection.execute(
          `INSERT INTO agreement_version
            (agreement_id, version_number, agreement_status_id, version_title, summary_of_changes, document_body, document_format_id, effective_from, effective_to, review_due_date, owner_team_id, supersedes_version_id, is_current, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [
            agreementId,
            nextVersionNumber,
            lookups.agreementStatuses.DRAFT,
            body.versionTitle ?? `${source.versionTitle} (Draft ${nextVersionNumber})`,
            body.summaryOfChanges ?? source.summaryOfChanges ?? null,
            source.documentBody,
            source.documentFormatId,
            source.effectiveFrom,
            source.effectiveTo,
            source.reviewDueDate,
            source.ownerTeamId,
            source.agreementVersionId,
            authUser?.userAccountId ?? null,
          ],
        )

        const newVersionId = Number((versionInsert as ResultSetHeader).insertId)

        await connection.execute(
          `INSERT INTO agreement_service (agreement_version_id, service_id)
           SELECT ?, service_id FROM agreement_service WHERE agreement_version_id = ?`,
          [newVersionId, source.agreementVersionId],
        )
        await connection.execute(
          `INSERT INTO agreement_party (agreement_version_id, party_type, role_label, client_id, internal_team_id, supplier_id, notes)
           SELECT ?, party_type, role_label, client_id, internal_team_id, supplier_id, notes
           FROM agreement_party WHERE agreement_version_id = ?`,
          [newVersionId, source.agreementVersionId],
        )
        await connection.execute(
          `INSERT INTO agreement_raci (agreement_version_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
           SELECT ?, raci_role_id, internal_team_id, client_id, supplier_id, notes
           FROM agreement_raci WHERE agreement_version_id = ?`,
          [newVersionId, source.agreementVersionId],
        )
        // Clone measures
        await connection.execute(
          `INSERT INTO agreement_measure (agreement_version_id, measure_category_id, measure_name, measure_description, measurement_unit_id, target_value, threshold_value, formula, measurement_source, measurement_frequency_id, reporting_period, sort_order)
           SELECT ?, measure_category_id, measure_name, measure_description, measurement_unit_id, target_value, threshold_value, formula, measurement_source, measurement_frequency_id, reporting_period, sort_order
           FROM agreement_measure WHERE agreement_version_id = ?`,
          [newVersionId, source.agreementVersionId],
        )
        // Clone measure RACIs (join on measure_name to map old → new measure IDs)
        await connection.execute(
          `INSERT INTO agreement_measure_raci (agreement_measure_id, raci_role_id, internal_team_id, client_id, supplier_id, notes)
           SELECT new_am.agreement_measure_id, amr.raci_role_id, amr.internal_team_id, amr.client_id, amr.supplier_id, amr.notes
           FROM agreement_measure_raci amr
           INNER JOIN agreement_measure old_am ON old_am.agreement_measure_id = amr.agreement_measure_id AND old_am.agreement_version_id = ?
           INNER JOIN agreement_measure new_am ON new_am.agreement_version_id = ? AND new_am.measure_name = old_am.measure_name`,
          [source.agreementVersionId, newVersionId],
        )

        await connection.commit()
        await writeAudit('agreement_version', newVersionId, 'CLONE', authUser?.userAccountId ?? null, { sourceVersionId }, { newVersionId })
        set.status = 201
        return await getAgreementDetail(agreementId)
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },
    {
      body: t.Object({
        sourceVersionId: t.Optional(t.Nullable(t.Numeric())),
        versionTitle: t.Optional(t.Nullable(t.String())),
        summaryOfChanges: t.Optional(t.Nullable(t.String())),
      }),
    },
  )
  .put(
    '/agreement-versions/:agreementVersionId',
    async ({ params, body, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        const editable = await ensureEditableVersion(versionId)
        const lookups = await getLookupIds()
        const connection = await pool.getConnection()

        try {
          await connection.beginTransaction()
          await connection.execute(
            `UPDATE agreement_version
               SET version_title = ?,
                   summary_of_changes = ?,
                   document_body = ?,
                   document_format_id = ?,
                   effective_from = ?,
                   review_due_date = ?,
                   owner_team_id = ?,
                   updated_at_UTC = UTC_TIMESTAMP()
             WHERE agreement_version_id = ?`,
            [
              body.versionTitle,
              body.summaryOfChanges ?? null,
              body.documentBody ?? null,
              lookups.documentFormats[body.documentFormatCode ?? 'MARKDOWN'],
              body.effectiveFrom ?? null,
              body.reviewDueDate ?? null,
              body.ownerTeamId ?? null,
              versionId,
            ],
          )

          await replaceVersionServices(connection, versionId, body.serviceIds)
          await replaceVersionParties(connection, versionId, body.partyLinks)
          if (body.raciAssignments) {
            await replaceVersionRaci(connection, versionId, body.raciAssignments, lookups)
          }
          await connection.commit()

          await writeAudit('agreement_version', versionId, 'UPDATE', authUser?.userAccountId ?? null, null, body)
          return await getAgreementDetail(editable.agreementId)
        } catch (error) {
          await connection.rollback()
          throw error
        } finally {
          connection.release()
        }
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
    {
      body: t.Object({
        versionTitle: t.String({ maxLength: 255 }),
        summaryOfChanges: t.Optional(t.Nullable(t.String())),
        documentBody: t.Optional(t.Nullable(t.String())),
        documentFormatCode: t.Optional(t.Union([t.Literal('MARKDOWN'), t.Literal('HTML'), t.Literal('TEXT')])),
        effectiveFrom: t.Optional(t.Nullable(t.String())),
        reviewDueDate: t.Optional(t.Nullable(t.String())),
        ownerTeamId: t.Optional(t.Nullable(t.Numeric())),
        serviceIds: t.Optional(t.Array(t.Numeric())),
        partyLinks: t.Optional(
          t.Array(
            t.Object({
              partyType: t.Union([t.Literal('CLIENT'), t.Literal('SUPPLIER'), t.Literal('TEAM')]),
              roleLabel: t.String({ maxLength: 100 }),
              clientId: t.Optional(t.Nullable(t.Numeric())),
              internalTeamId: t.Optional(t.Nullable(t.Numeric())),
              supplierId: t.Optional(t.Nullable(t.Numeric())),
              notes: t.Optional(t.Nullable(t.String())),
            }),
          ),
        ),
        raciAssignments: t.Optional(
          t.Array(
            t.Object({
              roleCode: t.Union([t.Literal('R'), t.Literal('A'), t.Literal('C'), t.Literal('I')]),
              internalTeamId: t.Optional(t.Nullable(t.Numeric())),
              clientId: t.Optional(t.Nullable(t.Numeric())),
              supplierId: t.Optional(t.Nullable(t.Numeric())),
              notes: t.Optional(t.Nullable(t.String())),
            }),
          ),
        ),
      }),
    },
  )
  .put(
    '/agreement-versions/:agreementVersionId/raci',
    async ({ params, body, authUser }) => {
      const versionId = Number(params.agreementVersionId)
      const editable = await ensureEditableVersion(versionId)
      const lookups = await getLookupIds()
      const connection = await pool.getConnection()

      try {
        await connection.beginTransaction()
        await replaceVersionRaci(connection, versionId, body.assignments, lookups)
        await connection.commit()
        await writeAudit('agreement_raci', versionId, 'REPLACE', authUser?.userAccountId ?? null, null, body)
        return await getAgreementDetail(editable.agreementId)
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    },
    {
      body: t.Object({
        assignments: t.Array(
          t.Object({
            roleCode: t.Union([t.Literal('R'), t.Literal('A'), t.Literal('C'), t.Literal('I')]),
            internalTeamId: t.Optional(t.Nullable(t.Numeric())),
            clientId: t.Optional(t.Nullable(t.Numeric())),
            supplierId: t.Optional(t.Nullable(t.Numeric())),
            notes: t.Optional(t.Nullable(t.String())),
          }),
        ),
      }),
    },
  )
  .post(
    '/agreement-versions/:agreementVersionId/status',
    async ({ params, body, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        const version = await ensureEditableVersion(versionId)
        const lookups = await getLookupIds()

        if (body.statusCode === 'UNDER_REVIEW') {
          if ((body.approverUserIds?.length ?? 0) === 0) {
            throw new HttpError(422, 'At least one approver is required to move into UNDER_REVIEW.')
          }

          // Validate every measure has exactly one Accountable RACI
          const [missingRows] = await pool.query<RowDataPacket[]>(
            'SELECT measure_name FROM vw_measures_missing_accountable WHERE agreement_version_id = ?',
            [versionId],
          )
          if (Array.isArray(missingRows) && missingRows.length > 0) {
            const names = (missingRows as any[]).map((r: any) => r.measure_name).join(', ')
            throw new HttpError(422, `The following measures are missing an Accountable RACI assignment: ${names}`)
          }

          const connection = await pool.getConnection()
          try {
            await connection.beginTransaction()
            await connection.execute('UPDATE agreement_version SET agreement_status_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?', [lookups.agreementStatuses.UNDER_REVIEW, versionId])
            await connection.execute('DELETE FROM agreement_approval WHERE agreement_version_id = ?', [versionId])
            for (const approverUserId of body.approverUserIds ?? []) {
              await connection.execute(
                'INSERT INTO agreement_approval (agreement_version_id, approver_user_id, approval_status_id) VALUES (?, ?, ?)',
                [versionId, approverUserId, lookups.approvalStatuses.PENDING],
              )
            }
            await connection.commit()
          } catch (error) {
            await connection.rollback()
            throw error
          } finally {
            connection.release()
          }
        }

        if (body.statusCode === 'DRAFT') {
          await db.update(agreementVersion).set({ agreementStatusId: lookups.agreementStatuses.DRAFT, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(agreementVersion.agreementVersionId, versionId))
        }

        if (body.statusCode === 'RETIRED') {
          await db.update(agreementVersion).set({ agreementStatusId: lookups.agreementStatuses.RETIRED, isCurrent: 0, updatedAt: sql`UTC_TIMESTAMP()` }).where(eq(agreementVersion.agreementVersionId, versionId))
        }

        await writeAudit('agreement_version', versionId, 'STATUS_CHANGE', authUser?.userAccountId ?? null, { from: version.statusCode }, body)
        return await getAgreementDetail(version.agreementId)
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
    {
      body: t.Object({
        statusCode: t.Union([t.Literal('DRAFT'), t.Literal('UNDER_REVIEW'), t.Literal('RETIRED')]),
        comment: t.Optional(t.Nullable(t.String())),
        approverUserIds: t.Optional(t.Array(t.Numeric())),
      }),
    },
  )
  .post(
    '/agreement-versions/:agreementVersionId/approvals',
    async ({ params, body, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        if (!authUser) {
          throw new HttpError(401, 'Unauthorized')
        }

        const versionRows = await db.select().from(agreementVersion).where(eq(agreementVersion.agreementVersionId, versionId)).limit(1)
        const version = versionRows[0]
        if (!version) {
          throw new HttpError(404, 'Agreement version not found')
        }

        const lookups = await getLookupIds()

        // Record the decision and evaluate "all approved?" inside one
        // transaction with the approval rows locked, so two approvers
        // deciding concurrently cannot both miss the final state.
        let becameFullyApproved = false
        const connection = await pool.getConnection()
        try {
          await connection.beginTransaction()

          const [lockedRows] = await connection.execute<RowDataPacket[]>(
            'SELECT agreement_approval_id, approver_user_id FROM agreement_approval WHERE agreement_version_id = ? FOR UPDATE',
            [versionId],
          )
          const mine = lockedRows.find((row) => row.approver_user_id === authUser.userAccountId)
          if (!mine) {
            throw new HttpError(403, 'Authenticated user is not an assigned approver for this version.')
          }

          await connection.execute(
            'UPDATE agreement_approval SET approval_status_id = ?, approval_comment = ?, actioned_at_UTC = UTC_TIMESTAMP() WHERE agreement_approval_id = ?',
            [lookups.approvalStatuses[body.decision], body.comment ?? null, mine.agreement_approval_id],
          )

          if (body.decision === 'APPROVED') {
            const [statusRows] = await connection.execute<RowDataPacket[]>(
              `SELECT aps.status_code FROM agreement_approval aa
                 INNER JOIN approval_status aps ON aps.approval_status_id = aa.approval_status_id
               WHERE aa.agreement_version_id = ?`,
              [versionId],
            )
            if (statusRows.every((row) => row.status_code === 'APPROVED')) {
              await connection.execute(
                'UPDATE agreement_version SET agreement_status_id = ?, approval_date_UTC = UTC_TIMESTAMP(), updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
                [lookups.agreementStatuses.APPROVED, versionId],
              )
              becameFullyApproved = true
            }
          }

          if (body.decision === 'REJECTED' || body.decision === 'RETURNED_FOR_REWORK') {
            await connection.execute(
              'UPDATE agreement_version SET agreement_status_id = ?, updated_at_UTC = UTC_TIMESTAMP() WHERE agreement_version_id = ?',
              [lookups.agreementStatuses.REJECTED, versionId],
            )
          }

          await connection.commit()
        } catch (error) {
          await connection.rollback()
          throw error
        } finally {
          connection.release()
        }

        if (becameFullyApproved) {
          await reconcileActiveVersions()
        }

        await writeAudit('agreement_approval', versionId, 'DECISION', authUser.userAccountId, null, body)
        return await getAgreementDetail(version.agreementId)
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
    {
      body: t.Object({
        decision: t.Union([t.Literal('APPROVED'), t.Literal('REJECTED'), t.Literal('RETURNED_FOR_REWORK')]),
        comment: t.Optional(t.Nullable(t.String())),
      }),
    },
  )
  // ── Measures ──────────────────────────────────────────────────────────────
  .get('/agreement-versions/:agreementVersionId/measures', async ({ params }) => {
    const versionId = Number(params.agreementVersionId)
    const measures = await db
      .select({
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
        createdAt: agreementMeasure.createdAt,
        updatedAt: agreementMeasure.updatedAt,
      })
      .from(agreementMeasure)
      .leftJoin(measureCategory, eq(agreementMeasure.measureCategoryId, measureCategory.measureCategoryId))
      .leftJoin(measurementUnit, eq(agreementMeasure.measurementUnitId, measurementUnit.measurementUnitId))
      .leftJoin(measurementFrequency, eq(agreementMeasure.measurementFrequencyId, measurementFrequency.measurementFrequencyId))
      .where(eq(agreementMeasure.agreementVersionId, versionId))
      .orderBy(agreementMeasure.sortOrder, agreementMeasure.agreementMeasureId)

    if (measures.length === 0) return { items: [] }

    const measureIds = measures.map((m) => m.agreementMeasureId)
    const raciRows = await db
      .select({
        agreementMeasureId: agreementMeasureRaci.agreementMeasureId,
        agreementMeasureRaciId: agreementMeasureRaci.agreementMeasureRaciId,
        roleCode: raciRole.roleCode,
        roleName: raciRole.roleName,
        internalTeamId: agreementMeasureRaci.internalTeamId,
        clientId: agreementMeasureRaci.clientId,
        supplierId: agreementMeasureRaci.supplierId,
        notes: agreementMeasureRaci.notes,
      })
      .from(agreementMeasureRaci)
      .innerJoin(raciRole, eq(agreementMeasureRaci.raciRoleId, raciRole.raciRoleId))
      .where(inArray(agreementMeasureRaci.agreementMeasureId, measureIds))

    return {
      items: measures.map((m) => ({
        ...m,
        raciAssignments: raciRows.filter((r) => r.agreementMeasureId === m.agreementMeasureId),
      })),
    }
  })
  .post(
    '/agreement-versions/:agreementVersionId/measures',
    async ({ params, body, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        await ensureEditableVersion(versionId)

        let result: unknown
        try {
          result = await db.insert(agreementMeasure).values({
            agreementVersionId: versionId,
            measureCategoryId: body.measureCategoryId ?? null,
            measureName: body.measureName,
            measureDescription: body.measureDescription ?? null,
            measurementUnitId: body.measurementUnitId ?? null,
            targetValue: body.targetValue ?? null,
            thresholdValue: body.thresholdValue ?? null,
            formula: body.formula ?? null,
            measurementSource: body.measurementSource ?? null,
            measurementFrequencyId: body.measurementFrequencyId ?? null,
            reportingPeriod: body.reportingPeriod ?? null,
            sortOrder: body.sortOrder ?? 0,
          })
        } catch (error) {
          if (error instanceof Error && error.message.includes('Duplicate entry')) {
            throw new HttpError(409, 'A measure with this name already exists on this version.')
          }
          throw error
        }
        const measureId = extractInsertId(result)

        await writeMeasureHistory(measureId, 'CREATE', body, authUser?.userAccountId ?? null)
        set.status = 201
        return { agreementMeasureId: measureId }
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
    {
      body: t.Object({
        measureCategoryId: t.Optional(t.Nullable(t.Numeric())),
        measureName: t.String({ maxLength: 255 }),
        measureDescription: t.Optional(t.Nullable(t.String())),
        measurementUnitId: t.Optional(t.Nullable(t.Numeric())),
        targetValue: t.Optional(t.Nullable(t.String())),
        thresholdValue: t.Optional(t.Nullable(t.String())),
        formula: t.Optional(t.Nullable(t.String())),
        measurementSource: t.Optional(t.Nullable(t.String())),
        measurementFrequencyId: t.Optional(t.Nullable(t.Numeric())),
        reportingPeriod: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
        sortOrder: t.Optional(t.Numeric()),
      }),
    },
  )
  .put(
    '/agreement-versions/:agreementVersionId/measures/:measureId',
    async ({ params, body, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        const measureId = Number(params.measureId)
        await ensureEditableVersion(versionId)

        const existing = await db
          .select()
          .from(agreementMeasure)
          .where(and(eq(agreementMeasure.agreementMeasureId, measureId), eq(agreementMeasure.agreementVersionId, versionId)))
          .limit(1)
        if (!existing[0]) throw new HttpError(404, 'Measure not found on this version.')

        await writeMeasureHistory(measureId, 'UPDATE', { before: existing[0], after: body }, authUser?.userAccountId ?? null)

        try {
          await db.update(agreementMeasure).set({
            measureCategoryId: body.measureCategoryId ?? null,
            measureName: body.measureName,
            measureDescription: body.measureDescription ?? null,
            measurementUnitId: body.measurementUnitId ?? null,
            targetValue: body.targetValue ?? null,
            thresholdValue: body.thresholdValue ?? null,
            formula: body.formula ?? null,
            measurementSource: body.measurementSource ?? null,
            measurementFrequencyId: body.measurementFrequencyId ?? null,
            reportingPeriod: body.reportingPeriod ?? null,
            sortOrder: body.sortOrder ?? 0,
            updatedAt: sql`UTC_TIMESTAMP()`,
          }).where(eq(agreementMeasure.agreementMeasureId, measureId))
        } catch (error) {
          if (error instanceof Error && error.message.includes('Duplicate entry')) {
            throw new HttpError(409, 'A measure with this name already exists on this version.')
          }
          throw error
        }

        return { agreementMeasureId: measureId }
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
    {
      body: t.Object({
        measureCategoryId: t.Optional(t.Nullable(t.Numeric())),
        measureName: t.String({ maxLength: 255 }),
        measureDescription: t.Optional(t.Nullable(t.String())),
        measurementUnitId: t.Optional(t.Nullable(t.Numeric())),
        targetValue: t.Optional(t.Nullable(t.String())),
        thresholdValue: t.Optional(t.Nullable(t.String())),
        formula: t.Optional(t.Nullable(t.String())),
        measurementSource: t.Optional(t.Nullable(t.String())),
        measurementFrequencyId: t.Optional(t.Nullable(t.Numeric())),
        reportingPeriod: t.Optional(t.Nullable(t.String({ maxLength: 100 }))),
        sortOrder: t.Optional(t.Numeric()),
      }),
    },
  )
  .delete(
    '/agreement-versions/:agreementVersionId/measures/:measureId',
    async ({ params, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        const measureId = Number(params.measureId)
        await ensureEditableVersion(versionId)

        const existing = await db
          .select()
          .from(agreementMeasure)
          .where(and(eq(agreementMeasure.agreementMeasureId, measureId), eq(agreementMeasure.agreementVersionId, versionId)))
          .limit(1)
        if (!existing[0]) throw new HttpError(404, 'Measure not found on this version.')

        await writeMeasureHistory(measureId, 'DELETE', existing[0], authUser?.userAccountId ?? null)

        await db.delete(agreementMeasureRaci).where(eq(agreementMeasureRaci.agreementMeasureId, measureId))
        await db.delete(agreementMeasure).where(eq(agreementMeasure.agreementMeasureId, measureId))

        set.status = 204
        return null
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
  )
  .put(
    '/agreement-versions/:agreementVersionId/measures/:measureId/raci',
    async ({ params, body, authUser, set }) => {
      try {
        const versionId = Number(params.agreementVersionId)
        const measureId = Number(params.measureId)
        await ensureEditableVersion(versionId)

        const existing = await db
          .select()
          .from(agreementMeasure)
          .where(and(eq(agreementMeasure.agreementMeasureId, measureId), eq(agreementMeasure.agreementVersionId, versionId)))
          .limit(1)
        if (!existing[0]) throw new HttpError(404, 'Measure not found on this version.')

        const lookups = await getLookupIds()
        const connection = await pool.getConnection()
        try {
          await connection.beginTransaction()
          await replaceMeasureRaci(connection, measureId, body.assignments, lookups)
          await connection.commit()
        } catch (error) {
          await connection.rollback()
          throw error
        } finally {
          connection.release()
        }

        await writeAudit('agreement_measure_raci', measureId, 'REPLACE', authUser?.userAccountId ?? null, null, body)
        return { agreementMeasureId: measureId }
      } catch (err) {
        return toHttpResponse(err, set)
      }
    },
    {
      body: t.Object({
        assignments: t.Array(
          t.Object({
            roleCode: t.Union([t.Literal('R'), t.Literal('A'), t.Literal('C'), t.Literal('I')]),
            internalTeamId: t.Optional(t.Nullable(t.Numeric())),
            clientId: t.Optional(t.Nullable(t.Numeric())),
            supplierId: t.Optional(t.Nullable(t.Numeric())),
            notes: t.Optional(t.Nullable(t.String())),
          }),
        ),
      }),
    },
  )
  .get('/agreement-versions/:agreementVersionId/measures/:measureId/history', async ({ params }) => {
    const measureId = Number(params.measureId)
    const rows = await db
      .select()
      .from(agreementMeasureHistory)
      .where(eq(agreementMeasureHistory.agreementMeasureId, measureId))
      .orderBy(desc(agreementMeasureHistory.changedAt))
    return { items: rows }
  })
  // ── Dashboard / Audit ─────────────────────────────────────────────────────
  .get('/dashboard/reviews', async () => {
    await reconcileActiveVersions()
    const [dueReviews, pendingApprovals, missingAccountable, recentlySuperseded] = await Promise.all([
      queryRows('SELECT * FROM vw_due_reviews ORDER BY review_due_date ASC'),
      queryRows('SELECT * FROM vw_pending_approvals ORDER BY agreement_approval_id DESC'),
      queryRows('SELECT * FROM vw_versions_missing_accountable ORDER BY agreement_version_id DESC'),
      queryRows("SELECT * FROM vw_version_history WHERE status_code = 'SUPERSEDED' ORDER BY updated_at_UTC DESC LIMIT 20"),
    ])

    return {
      dueReviews,
      pendingApprovals,
      missingAccountable,
      recentlySuperseded,
    }
  })
  .get(
    '/audit',
    async ({ query }) => {
      const limit = Math.min(Math.max(Number(query.limit ?? 200), 1), 500)
      const offset = Math.max(Number(query.offset ?? 0), 0)
      const rows = await db
        .select({
          auditLogId:    auditLog.auditLogId,
          entityType:    auditLog.entityType,
          entityId:      auditLog.entityId,
          action:        auditLog.actionType,
          details:       auditLog.newData,
          oldData:       auditLog.oldData,
          changedByUserId: auditLog.changedByUserId,
          changedByName: userAccount.fullName,
          changedAt:     auditLog.changedAt,
        })
        .from(auditLog)
        .leftJoin(userAccount, eq(auditLog.changedByUserId, userAccount.userAccountId))
        .orderBy(desc(auditLog.auditLogId))
        .limit(limit)
        .offset(offset)
      return { items: rows, limit, offset }
    },
    {
      query: t.Object({
        limit: t.Optional(t.Numeric()),
        offset: t.Optional(t.Numeric()),
      }),
    },
  )
  .onError(({ error, set, code }) => {
    // Always respond with JSON
    set.headers = { ...(set.headers as Record<string, string>), 'content-type': 'application/json' }

    // Route not found — Elysia sets code 'NOT_FOUND' but defaults status to 400
    if (code === 'NOT_FOUND') {
      set.status = 404
      return { error: 'Endpoint not found' }
    }

    // Elysia schema validation failure — normalise to { error: string }
    // NOTE: In Elysia 1.x validation errors may bypass onError; this branch is
    // a best-effort fallback for any that do reach here.
    if (code === 'VALIDATION') {
      set.status = 422
      try {
        const parsed = JSON.parse((error as any).message ?? '{}') as Record<string, unknown>
        const msg = (parsed.summary as string) ?? (parsed.message as string) ?? 'Validation failed'
        return { error: msg }
      } catch {
        return { error: 'Validation failed' }
      }
    }

    // HttpError carries its own status code (404, 401, 403, 409, 422 …)
    const httpErr = error as any
    const msg: string = httpErr?.message ?? 'An unexpected error occurred'
    if (typeof httpErr?.statusCode === 'number' && httpErr.statusCode >= 400) {
      set.status = httpErr.statusCode
      return { error: msg }
    }

    // Unexpected errors — keep any 4xx/5xx already set, otherwise 500
    const current = set.status as number
    set.status = current >= 400 ? current : 500
    return { error: msg }
  })

await initializeDatabaseOnce()

const shouldInitOnly = process.argv.includes('--init-db')

if (shouldInitOnly) {
  console.log('Database initialized.')
  await pool.end()
} else {
  app.listen(API_PORT)
  console.log(`API listening on http://127.0.0.1:${API_PORT}`)
}
