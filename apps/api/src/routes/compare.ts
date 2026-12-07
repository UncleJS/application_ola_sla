// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { t } from 'elysia'
import type { BaseApp } from '../http/app'
import { getAgreementDetail, getVersionList } from '../domain/readModels'
import { loadNames } from '../domain/nameLookup'
import { compareVersions, type VersionLike } from '../domain/versionCompare'
import { HttpError } from '../lib/errors'
import { parseId } from '../lib/validation'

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
