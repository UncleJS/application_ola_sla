// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import { eq, isNotNull, sql } from 'drizzle-orm'
import {
  businessUnit,
  client,
  clientArea,
  internalTeam,
  measureCategory,
  measurementFrequency,
  measurementUnit,
  service,
  serviceCategory,
  supplier,
  userAccount,
} from '@application-ola-sla/db'
import { writeAudit } from '../audit'
import { requireUser } from '../auth/guard'
import { signSessionToken } from '../auth/jwt'
import { hashPassword } from '../auth/login'
import { db } from '../db/pool'
import { assertOtherActiveAdmin, lockActiveAdminIds, lockEditableMasterRow, masterWrite } from '../domain/master'
import type { BaseApp } from '../http/app'
import { Email, Id, Name, OptId, OptStr, OptText, Password } from '../http/schemas'
import { normalizeEmail } from '../lib/text'
import { extractInsertId, keepIfOmitted } from '../lib/util'
import { assertPasswordPolicy, parseId } from '../lib/validation'
import {
  registerMasterArchive,
  registerMasterCreate,
  registerMasterRestore,
  registerMasterUpdate,
  type MasterResource,
} from './masterFactory'

// ── Master data resources (archive-only, never hard-deleted) ─────────────────

const MASTER_RESOURCES: MasterResource[] = [
  {
    path: 'clients',
    kind: 'clients',
    table: client,
    idColumn: client.clientId,
    idKey: 'clientId',
    createBody: t.Object({ clientName: Name(255), clientType: OptStr(100) }),
    createFields: { clientName: 'required', clientType: 'optional' },
    code: { kind: 'slug', target: 'client', nameField: 'clientName', codeField: 'clientCode' },
  },
  {
    path: 'client-areas',
    kind: 'clientAreas',
    table: clientArea,
    idColumn: clientArea.clientAreaId,
    idKey: 'clientAreaId',
    createBody: t.Object({ clientId: Id, areaName: Name(255), areaType: OptStr(100) }),
    updateBody: t.Object({ clientId: OptId, areaName: Name(255), areaType: OptStr(100) }),
    createFields: { clientId: 'requiredFk', areaName: 'required', areaType: 'optional' },
  },
  {
    path: 'business-units',
    kind: 'businessUnits',
    table: businessUnit,
    idColumn: businessUnit.buId,
    archivedAtColumn: businessUnit.archivedAt,
    idKey: 'buId',
    list: true,
    createBody: t.Object({ clientId: Id, buName: Name(200), description: OptText }),
    updateBody: t.Object({ clientId: OptId, buName: Name(200), description: OptText }),
    createFields: { clientId: 'requiredFk', buName: 'required', description: 'optional' },
    code: { kind: 'slug', target: 'businessUnit', nameField: 'buName', codeField: 'buCode' },
  },
  {
    path: 'teams',
    kind: 'teams',
    table: internalTeam,
    idColumn: internalTeam.internalTeamId,
    idKey: 'internalTeamId',
    createBody: t.Object({ teamName: Name(255), description: OptText, buId: OptId }),
    createFields: { teamName: 'required', description: 'optional', buId: 'optional' },
  },
  {
    path: 'suppliers',
    kind: 'suppliers',
    table: supplier,
    idColumn: supplier.supplierId,
    idKey: 'supplierId',
    createBody: t.Object({ supplierName: Name(255), supplierType: OptStr(100) }),
    createFields: { supplierName: 'required', supplierType: 'optional' },
    code: { kind: 'slug', target: 'supplier', nameField: 'supplierName', codeField: 'supplierCode' },
  },
  {
    path: 'service-categories',
    kind: 'serviceCategories',
    table: serviceCategory,
    idColumn: serviceCategory.serviceCategoryId,
    idKey: 'serviceCategoryId',
    createBody: t.Object({ categoryName: Name(255) }),
    updateBody: t.Object({ categoryCode: Name(100), categoryName: Name(255) }),
    createFields: { categoryName: 'required' },
    // The code is assigned on create and editable afterwards.
    updateFields: { categoryCode: 'required', categoryName: 'required' },
    code: { kind: 'sequence', prefix: 'SC', table: 'service_category', column: 'category_code', codeField: 'categoryCode' },
  },
  {
    path: 'services',
    kind: 'services',
    table: service,
    idColumn: service.serviceId,
    idKey: 'serviceId',
    createBody: t.Object({ serviceCategoryId: OptId, serviceName: Name(255), serviceDescription: OptText, serviceOwnerTeamId: OptId }),
    createFields: { serviceCategoryId: 'optional', serviceName: 'required', serviceDescription: 'optional', serviceOwnerTeamId: 'optional' },
  },
  // User accounts have their own create/update routes below (password, admin flag).
  { path: 'users', kind: 'users', archiveOnly: true },
  {
    path: 'measure-categories',
    kind: 'measureCategories',
    table: measureCategory,
    idColumn: measureCategory.measureCategoryId,
    archivedAtColumn: measureCategory.archivedAt,
    idKey: 'measureCategoryId',
    list: true,
    createBody: t.Object({ categoryCode: Name(100), categoryName: Name(255) }),
    createFields: { categoryCode: 'required', categoryName: 'required' },
  },
  {
    path: 'measurement-units',
    kind: 'measurementUnits',
    table: measurementUnit,
    idColumn: measurementUnit.measurementUnitId,
    archivedAtColumn: measurementUnit.archivedAt,
    idKey: 'measurementUnitId',
    list: true,
    createBody: t.Object({ unitCode: Name(50), unitName: Name(100), unitSymbol: OptStr(20) }),
    createFields: { unitCode: 'required', unitName: 'required', unitSymbol: 'optional' },
  },
  {
    path: 'measurement-frequencies',
    kind: 'measurementFrequencies',
    table: measurementFrequency,
    idColumn: measurementFrequency.measurementFrequencyId,
    archivedAtColumn: measurementFrequency.archivedAt,
    idKey: 'measurementFrequencyId',
    list: true,
    createBody: t.Object({ frequencyCode: Name(50), frequencyName: Name(100) }),
    createFields: { frequencyCode: 'required', frequencyName: 'required' },
  },
]

// ── User accounts: create / edit ─────────────────────────────────────────────

const userRoutes = (app: BaseApp) =>
  app
    .post(
      '/master/users',
      async ({ body, authUser, set }) => {
        const actor = requireUser(authUser)
        assertPasswordPolicy(body.password)
        const passwordHash = await hashPassword(body.password)
        const userAccountId = await masterWrite(async ({ tx }) => {
          const id = extractInsertId(await tx.insert(userAccount).values({
            fullName: body.fullName,
            emailAddress: normalizeEmail(body.emailAddress),
            passwordHash,
            internalTeamId: body.internalTeamId ?? null,
            teamRoleId: body.teamRoleId ?? null,
            isAdmin: body.isAdmin ? 1 : 0,
          }))
          await writeAudit(tx, 'user_account', id, 'CREATE', actor.userAccountId, null, { ...body, emailAddress: normalizeEmail(body.emailAddress) })
          return id
        })
        set.status = 201
        return { userAccountId }
      },
      {
        body: t.Object({
          fullName: Name(255),
          emailAddress: Email,
          password: Password,
          internalTeamId: OptId,
          teamRoleId: OptId,
          isAdmin: t.Optional(t.Boolean()),
        }),
      },
    )
    .put('/master/users/:id', async ({ params, body, authUser, jwt }) => {
      const actor = requireUser(authUser)
      const id = parseId(params.id)
      if (body.password) assertPasswordPolicy(body.password)
      const passwordHash = body.password ? await hashPassword(body.password) : null
      const newTokenVersion = await masterWrite(async ({ conn, tx }) => {
        // A possible demotion locks the admin set before the user row (one lock order).
        const activeAdminIds = body.isAdmin === false ? await lockActiveAdminIds(conn) : null
        const { raw, row: old } = await lockEditableMasterRow(conn, 'users', id)
        const demoting = body.isAdmin === false && Number(raw.is_admin) === 1
        if (demoting && activeAdminIds) assertOtherActiveAdmin(activeAdminIds, id)

        const updates: Partial<typeof userAccount.$inferInsert> = {
          fullName: body.fullName,
          emailAddress: normalizeEmail(body.emailAddress),
          ...keepIfOmitted({ teamRoleId: body.teamRoleId }),
          updatedAt: sql`UTC_TIMESTAMP()` as never,
        }
        // Omitted fields stay unchanged; explicit null clears them.
        if (body.internalTeamId !== undefined) updates.internalTeamId = body.internalTeamId
        if (body.isAdmin !== undefined) updates.isAdmin = body.isAdmin ? 1 : 0
        if (passwordHash) {
          updates.passwordHash = passwordHash
          // Revokes every token issued so far (the guard requires an exact
          // match), atomically with the new hash in this transaction.
          updates.tokenVersion = sql`${userAccount.tokenVersion} + 1` as never
          // Audit only: when the password last changed (UTC).
          updates.passwordChangedAt = sql`UTC_TIMESTAMP(3)` as never
        }
        await tx.update(userAccount).set(updates).where(eq(userAccount.userAccountId, id))
        await writeAudit(tx, 'user_account', id, 'UPDATE', actor.userAccountId, old, {
          ...body,
          emailAddress: normalizeEmail(body.emailAddress),
          password: undefined,
          passwordChanged: Boolean(passwordHash),
        })
        if (!passwordHash) return null
        const [fresh] = await tx
          .select({ tokenVersion: userAccount.tokenVersion })
          .from(userAccount)
          .where(eq(userAccount.userAccountId, id))
        return fresh.tokenVersion
      })
      // Changing your own password revokes your session too: hand back a token
      // for the new version so the caller stays signed in.
      if (newTokenVersion !== null && id === actor.userAccountId) {
        return { ok: true, token: await signSessionToken(jwt, { userAccountId: id, tokenVersion: newTokenVersion }) }
      }
      return { ok: true }
    }, {
      body: t.Object({
        fullName: Name(255),
        emailAddress: Email,
        password: t.Optional(t.Nullable(t.Union([t.Literal(''), Password]))),
        teamRoleId: OptId,
        internalTeamId: OptId,
        isAdmin: t.Optional(t.Boolean()),
      }),
    })

// ── Archived listing (admin only) ────────────────────────────────────────────

const archivedRoute = (app: BaseApp) =>
  app.get('/master/archived', async () => {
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

/** All /master routes. Writes and /master/archived are admin-only (see the guard). */
export function masterRoutes(app: BaseApp) {
  for (const resource of MASTER_RESOURCES) registerMasterCreate(app, resource)
  userRoutes(app)
  for (const resource of MASTER_RESOURCES) registerMasterUpdate(app, resource)
  for (const resource of MASTER_RESOURCES) registerMasterArchive(app, resource)
  archivedRoute(app)
  for (const resource of MASTER_RESOURCES) registerMasterRestore(app, resource)
  return app
}
