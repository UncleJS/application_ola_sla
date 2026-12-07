// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { queryRows } from '../db/pool'
import type { NameLookup, VersionLike } from './versionCompare'

type Ids = { internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null }

/**
 * Names of the teams, clients and suppliers the versions (and `extra` items)
 * refer to, archived ones included.
 */
export async function loadNames(versions: VersionLike[], extra: Ids[] = []): Promise<NameLookup> {
  const teams = new Set<number>()
  const clients = new Set<number>()
  const suppliers = new Set<number>()
  const add = (item: Ids) => {
    if (item.internalTeamId != null) teams.add(item.internalTeamId)
    if (item.clientId != null) clients.add(item.clientId)
    if (item.supplierId != null) suppliers.add(item.supplierId)
  }
  for (const item of extra) add(item)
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
