// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { BaseApp } from '../http/app'
import { queryRows } from '../db/pool'
import { getAgreementDetail, getVersionList } from '../domain/readModels'
import { compareVersions, type NameLookup, type VersionLike } from '../domain/versionCompare'
import { HttpError } from '../lib/errors'
import { parseId } from '../lib/validation'

type Ids = { internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null }

/** Names of the teams, clients and suppliers the versions refer to, archived ones included. */
async function loadNames(versions: VersionLike[]): Promise<NameLookup> {
  const teams = new Set<number>()
  const clients = new Set<number>()
  const suppliers = new Set<number>()
  const add = (item: Ids) => {
    if (item.internalTeamId != null) teams.add(item.internalTeamId)
    if (item.clientId != null) clients.add(item.clientId)
    if (item.supplierId != null) suppliers.add(item.supplierId)
  }
  for (const version of versions) {
    if (version.ownerTeamId != null) teams.add(version.ownerTeamId)
    for (const item of version.raciAssignments ?? []) add(item)
    for (const item of version.parties ?? []) add(item)
    for (const measure of version.measures ?? []) for (const item of measure.raciAssignments ?? []) add(item)
  }
  const load = async (ids: Set<number>, sql: string) => {
    if (ids.size === 0) return new Map<number, string>()
    const rows = await queryRows(sql, [[...ids]])
    return new Map(rows.map((row) => [Number(row.id), String(row.name)]))
  }
  const [teamNames, clientNames, supplierNames] = await Promise.all([
    load(teams, 'SELECT internal_team_id AS id, team_name AS name FROM internal_team WHERE internal_team_id IN (?)'),
    load(clients, 'SELECT client_id AS id, client_name AS name FROM client WHERE client_id IN (?)'),
    load(suppliers, 'SELECT supplier_id AS id, supplier_name AS name FROM supplier WHERE supplier_id IN (?)'),
  ])
  return {
    team: (id) => teamNames.get(id) ?? null,
    client: (id) => clientNames.get(id) ?? null,
    supplier: (id) => supplierNames.get(id) ?? null,
  }
}

const header = (version: VersionLike) => ({
  agreementVersionId: version.agreementVersionId,
  versionNumber: version.versionNumber,
  versionTitle: version.versionTitle,
  statusCode: version.statusCode,
})

/** A version id in the query string: 1–10 digits (other values are a 422 from validation). */
const VersionIdParam = t.String({ pattern: '^[0-9]{1,10}$' })

export const compareRoutes = (app: BaseApp) =>
  app
  // The agreement's versions without their content, for choosing what to compare.
  .get('/agreements/:agreementId/versions', ({ params }) => getVersionList(parseId(params.agreementId)))
  // Compare two versions of one agreement: `from` is the older side, `to` the newer.
  .get(
    '/agreements/:agreementId/compare',
    async ({ params, query }) => {
      const agreementId = parseId(params.agreementId)
      const fromId = Number(query.from)
      const toId = Number(query.to)
      if (fromId === toId) throw new HttpError(422, 'Choose two different versions to compare.')
      // Only the two versions are loaded, not every version's document.
      const detail = await getAgreementDetail(agreementId, [fromId, toId])
      const versions = detail.versions as VersionLike[]
      const from = versions.find((version) => version.agreementVersionId === fromId)
      const to = versions.find((version) => version.agreementVersionId === toId)
      if (!from || !to) throw new HttpError(404, 'Version not found on this agreement.')
      const names = await loadNames([from, to])
      return {
        agreementId,
        from: header(from),
        to: header(to),
        ...compareVersions(from, to, names),
      }
    },
    { query: t.Object({ from: VersionIdParam, to: VersionIdParam }) },
  )
