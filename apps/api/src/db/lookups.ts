// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { agreementStatus, agreementType, approvalStatus, documentFormat, raciRole } from '@application-ola-sla/db'
import { db } from './pool'

export async function loadLookups() {
  const [types, statuses, approvals, raciRoles, formats] = await Promise.all([
    db.select().from(agreementType),
    db.select().from(agreementStatus),
    db.select().from(approvalStatus),
    db.select().from(raciRole),
    db.select().from(documentFormat),
  ])

  return {
    agreementTypes: Object.fromEntries(types.map((item) => [item.typeCode, item.agreementTypeId])) as Record<string, number>,
    agreementStatuses: Object.fromEntries(statuses.map((item) => [item.statusCode, item.agreementStatusId])) as Record<string, number>,
    agreementStatusCodes: Object.fromEntries(statuses.map((item) => [item.agreementStatusId, item.statusCode])) as Record<number, string>,
    approvalStatuses: Object.fromEntries(approvals.map((item) => [item.statusCode, item.approvalStatusId])) as Record<string, number>,
    raciRoles: Object.fromEntries(raciRoles.map((item) => [item.roleCode, item.raciRoleId])) as Record<string, number>,
    documentFormats: Object.fromEntries(formats.map((item) => [item.formatCode, item.documentFormatId])) as Record<string, number>,
  }
}

export type Lookups = Awaited<ReturnType<typeof loadLookups>>

let lookupsPromise: Promise<Lookups> | null = null
export function getLookupIds() {
  lookupsPromise ??= loadLookups().catch((error) => {
    lookupsPromise = null
    throw error
  })
  return lookupsPromise
}
