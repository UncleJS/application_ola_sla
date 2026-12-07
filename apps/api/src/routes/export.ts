// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Agreement version export (Markdown or HTML) for readers without an account.
 * Any signed-in user may export any version they can read, as with the
 * agreement detail; the file is a download, never rendered by the API origin.
 */

import { t } from 'elysia'
import { requireUser } from '../auth/guard'
import { queryRows } from '../db/pool'
import { contentDisposition } from '../domain/attachments'
import {
  type ExportFormat,
  type ExportModel,
  exportFileName,
  HTML_EXPORT_CSP,
  renderHtml,
  renderMarkdown,
} from '../domain/export'
import { loadNames } from '../domain/nameLookup'
import { getAgreementDetail } from '../domain/readModels'
import { cleanDecimal, directionLabel, targetName, unitLabel, type VersionLike } from '../domain/versionCompare'
import type { BaseApp } from '../http/app'
import { HttpError } from '../lib/errors'
import { parseId } from '../lib/validation'

const CONTENT_TYPES: Record<ExportFormat, string> = {
  md: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
}

const blankToNull = (value: string | null | undefined) => (value == null || String(value).trim() === '' ? null : String(value))

/** Everything the export shows for one version, names resolved (archived records included). */
async function buildExportModel(versionId: number): Promise<ExportModel> {
  const [owner] = await queryRows('SELECT agreement_id FROM agreement_version WHERE agreement_version_id = ?', [versionId])
  if (!owner) throw new HttpError(404, 'Agreement version not found.')
  const detail = await getAgreementDetail(Number(owner.agreement_id), [versionId])
  const version = detail.versions.find((item) => item.agreementVersionId === versionId)
  if (!version) throw new HttpError(404, 'Agreement version not found.')
  const record = detail.agreement

  const names = await loadNames([version as VersionLike], [{ clientId: record.clientId }, { internalTeamId: record.owningTeamId }])
  const approverIds = [...new Set(version.approvals.map((a) => a.approverUserId).filter((id): id is number => id != null))]
  const approvers = new Map<number, string>()
  if (approverIds.length > 0) {
    for (const row of await queryRows('SELECT user_account_id, full_name FROM user_account WHERE user_account_id IN (?)', [approverIds])) {
      approvers.set(Number(row.user_account_id), String(row.full_name))
    }
  }

  type RaciRow = { roleCode: string; roleName?: string | null; internalTeamId?: number | null; clientId?: number | null; supplierId?: number | null; notes?: string | null }
  const raci = (items: RaciRow[]) =>
    items.map((item) => ({ role: item.roleName ?? item.roleCode, target: targetName(item, names), notes: blankToNull(item.notes) }))

  const approvals = [...version.approvals].sort((a, b) => {
    const at = a.actionedAt ? a.actionedAt.getTime() : Number.MAX_SAFE_INTEGER
    const bt = b.actionedAt ? b.actionedAt.getTime() : Number.MAX_SAFE_INTEGER
    return at - bt || a.agreementApprovalId - b.agreementApprovalId
  })

  return {
    agreement: {
      code: record.agreementCode,
      title: record.agreementTitle,
      typeCode: record.agreementTypeCode,
      clientName: record.clientId == null ? null : names.client(record.clientId),
      owningTeamName: record.owningTeamId == null ? null : names.team(record.owningTeamId),
      archived: record.archivedAt != null,
    },
    version: {
      number: version.versionNumber,
      title: version.versionTitle,
      statusCode: version.statusCode,
      formatCode: version.documentFormatCode,
      effectiveFrom: version.effectiveFrom,
      reviewDueDate: version.reviewDueDate,
      approvalDate: version.approvalDate,
      ownerTeamName: version.ownerTeamId == null ? null : names.team(version.ownerTeamId),
      summaryOfChanges: blankToNull(version.summaryOfChanges),
      documentBody: version.documentBody,
    },
    services: version.services.map((item) => item.serviceName).sort((a, b) => a.localeCompare(b, 'en')),
    parties: version.parties.map((party) => ({
      partyType: party.partyType,
      party: targetName(party, names).replace(/^(Team|Client|Supplier): /, ''),
      roleLabel: party.roleLabel,
      notes: blankToNull(party.notes),
    })),
    raci: raci(version.raciAssignments),
    measures: version.measures.map((measure) => ({
      name: measure.measureName,
      fields: [
        ['Description', blankToNull(measure.measureDescription)],
        ['Category', blankToNull(measure.categoryName)],
        ['Unit', unitLabel(measure)],
        ['Target', cleanDecimal(measure.targetValue)],
        ['Threshold', cleanDecimal(measure.thresholdValue)],
        ['Better when', directionLabel(measure.higherIsBetter)],
        ['Formula', blankToNull(measure.formula)],
        ['Measurement source', blankToNull(measure.measurementSource)],
        ['Frequency', blankToNull(measure.frequencyName)],
        ['Reporting period', blankToNull(measure.reportingPeriod)],
      ],
      raci: raci(measure.raciAssignments),
    })),
    approvals: approvals.map((approval) => ({
      approver: approval.approverUserId == null ? '—' : (approvers.get(approval.approverUserId) ?? `user#${approval.approverUserId}`),
      status: approval.statusCode,
      actionedAt: approval.actionedAt,
      comment: blankToNull(approval.approvalComment),
    })),
    generatedAt: new Date(),
  }
}

export const exportRoutes = (app: BaseApp) =>
  app.get(
    '/agreement-versions/:agreementVersionId/export',
    async ({ params, query, authUser, set }) => {
      requireUser(authUser)
      const versionId = parseId(params.agreementVersionId)
      const format = query.format as ExportFormat
      const model = await buildExportModel(versionId)
      const content = format === 'html' ? renderHtml(model) : renderMarkdown(model)
      return new Response(content, {
        status: 200,
        headers: {
          ...(set.headers as Record<string, string>),
          'content-type': CONTENT_TYPES[format],
          'content-disposition': contentDisposition(exportFileName(model.agreement.code, model.version.number, format)),
          'x-content-type-options': 'nosniff',
          // Opened straight from the API origin it may show, but nothing in it may run.
          'content-security-policy': `${HTML_EXPORT_CSP}; sandbox`,
          'cache-control': 'private, no-store',
          'access-control-expose-headers': 'content-disposition',
        },
      })
    },
    { query: t.Object({ format: t.Union([t.Literal('md'), t.Literal('html')]) }) },
  )
