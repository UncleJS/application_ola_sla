// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/**
 * Attachments on agreement versions: signed PDFs and supporting documents.
 *
 * - Upload (multipart, one `file` field): admins or the owning team, any
 *   version status, not on archived agreements. The type is judged from the
 *   bytes (PDF, DOCX, XLSX, PNG, JPEG), at most 20 MiB, and the name must end
 *   in an extension that matches the content.
 * - List and download: any signed-in user. Archived attachments stay listed
 *   (with includeArchived) but only admins and the owning team may download them.
 * - Archive / restore instead of delete. The same content cannot be attached
 *   twice among a version's active attachments.
 */

import { t } from 'elysia'
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { writeAudit } from '../audit'
import type { AuthUser } from '../auth/guard'
import { requireUser } from '../auth/guard'
import { getLookupIds } from '../db/lookups'
import { onDuplicate, queryRows, withTransaction } from '../db/pool'
import {
  ALLOWED_EXTENSIONS,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TYPES,
  checkFileName,
  contentDisposition,
  isSha256Hex,
  kindForMimeType,
  sniffAttachment,
} from '../domain/attachments'
import { assertAgreementPermission, assertCanMutateAgreement, type LockedAgreement, lockVersion } from '../domain/locking'
import type { BaseApp } from '../http/app'
import { ArchiveBody } from '../http/schemas'
import { blobPath, sha256Hex, storeBlob, storedSize } from '../lib/attachmentStore'
import { HttpError } from '../lib/errors'
import { utcLogStamp } from '../lib/util'
import { parseId } from '../lib/validation'

const ATTACHMENT_SELECT = `SELECT f.agreement_attachment_id, f.agreement_version_id, f.file_name, f.mime_type,
       f.size_bytes, f.sha256, f.uploaded_by_user_id, u.full_name AS uploaded_by_name,
       DATE_FORMAT(f.uploaded_at_UTC, '%Y-%m-%dT%H:%i:%sZ') AS uploaded_at,
       DATE_FORMAT(f.archived_at_UTC, '%Y-%m-%dT%H:%i:%sZ') AS archived_at, f.archived_reason
  FROM agreement_attachment f
  LEFT JOIN user_account u ON u.user_account_id = f.uploaded_by_user_id`

const toAttachment = (row: RowDataPacket) => ({
  agreementAttachmentId: Number(row.agreement_attachment_id),
  agreementVersionId: Number(row.agreement_version_id),
  fileName: String(row.file_name),
  mimeType: row.mime_type ?? null,
  sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes),
  sha256: row.sha256 ?? null,
  uploadedByUserId: Number(row.uploaded_by_user_id),
  uploadedByName: row.uploaded_by_name ?? null,
  uploadedAt: String(row.uploaded_at),
  archivedAt: row.archived_at ?? null,
  archivedReason: row.archived_reason ?? null,
})

/** The agreement behind a version (no lock), for permission checks on reads. */
async function versionAgreement(versionId: number): Promise<LockedAgreement | null> {
  const rows = await queryRows(
    `SELECT a.agreement_id, a.owning_team_id, a.created_by_user_id, a.current_version_id, a.archived_at_UTC
       FROM agreement_version v JOIN agreement a ON a.agreement_id = v.agreement_id
      WHERE v.agreement_version_id = ?`,
    [versionId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    agreementId: Number(row.agreement_id),
    owningTeamId: row.owning_team_id == null ? null : Number(row.owning_team_id),
    createdByUserId: Number(row.created_by_user_id),
    currentVersionId: row.current_version_id == null ? null : Number(row.current_version_id),
    archivedAt: row.archived_at_UTC ?? null,
  }
}

const hasPermission = (user: AuthUser, agreementRow: LockedAgreement) => {
  try {
    assertAgreementPermission(user, agreementRow)
    return true
  } catch {
    return false
  }
}

/** A version's attachments (newest first) and whether the caller may upload. */
async function getAttachments(versionId: number, user: AuthUser, includeArchived: boolean) {
  const agreementRow = await versionAgreement(versionId)
  if (!agreementRow) throw new HttpError(404, 'Agreement version not found.')
  const rows = await queryRows(
    `${ATTACHMENT_SELECT} WHERE f.agreement_version_id = ?${includeArchived ? '' : ' AND f.archived_at_UTC IS NULL'}
      ORDER BY f.uploaded_at_UTC DESC, f.agreement_attachment_id DESC`,
    [versionId],
  )
  return {
    agreementVersionId: versionId,
    canUpload: agreementRow.archivedAt == null && hasPermission(user, agreementRow),
    maxSizeBytes: ATTACHMENT_MAX_BYTES,
    allowedExtensions: ALLOWED_EXTENSIONS,
    items: rows.map(toAttachment),
  }
}

/** Lock an attachment's version and agreement, check the caller may change it, and lock the attachment row. */
async function lockAttachment(conn: PoolConnection, attachmentId: number, user: AuthUser) {
  const [probe] = await conn.execute<RowDataPacket[]>(
    'SELECT agreement_version_id FROM agreement_attachment WHERE agreement_attachment_id = ?',
    [attachmentId],
  )
  if (!probe[0]) throw new HttpError(404, 'Attachment not found.')
  const versionId = Number(probe[0].agreement_version_id)
  const locked = await lockVersion(conn, versionId, await getLookupIds())
  assertCanMutateAgreement(user, locked.agreementRow)
  // Lock only the attachment row (the joined user_account row must not be locked).
  await conn.execute('SELECT agreement_attachment_id FROM agreement_attachment WHERE agreement_attachment_id = ? FOR UPDATE', [attachmentId])
  const [rows] = await conn.execute<RowDataPacket[]>(`${ATTACHMENT_SELECT} WHERE f.agreement_attachment_id = ?`, [attachmentId])
  if (!rows[0]) throw new HttpError(404, 'Attachment not found.')
  return { versionId, attachment: toAttachment(rows[0]) }
}

/** The active attachment on a version with this content, if any (a locking read: the version is locked). */
async function activeDuplicate(conn: PoolConnection, versionId: number, sha256: string, exceptId = 0) {
  const [rows] = await conn.execute<RowDataPacket[]>(
    `SELECT file_name FROM agreement_attachment
      WHERE agreement_version_id = ? AND sha256 = ? AND archived_at_UTC IS NULL AND agreement_attachment_id <> ?
      LOCK IN SHARE MODE`,
    [versionId, sha256, exceptId],
  )
  return rows[0] ? String(rows[0].file_name) : null
}

const duplicateMessage = (name: string) => `this file is already attached to the version as "${name}".`
const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Read the single `file` part of a multipart upload. */
async function readUpload(request: Request): Promise<File> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (mediaType !== 'multipart/form-data') {
    throw new HttpError(415, 'Upload the file as multipart/form-data with one "file" field.')
  }
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    throw new HttpError(400, 'The multipart body could not be read.')
  }
  const parts = form.getAll('file')
  if (parts.length !== 1 || typeof parts[0] === 'string') {
    throw new HttpError(422, 'Send exactly one file, in a field named "file".')
  }
  return parts[0] as File
}

export const attachmentRoutes = (app: BaseApp) =>
  app
    .get(
      '/agreement-versions/:agreementVersionId/attachments',
      ({ params, query, authUser }) =>
        getAttachments(parseId(params.agreementVersionId), requireUser(authUser), query.includeArchived === 'true'),
      { query: t.Object({ includeArchived: t.Optional(t.Union([t.Literal('true'), t.Literal('false')])) }) },
    )
    .post(
      '/agreement-versions/:agreementVersionId/attachments',
      async ({ params, request, authUser, set }) => {
        const actor = requireUser(authUser)
        const versionId = parseId(params.agreementVersionId)

        // Refuse outsiders and read-only agreements before parsing up to 20 MiB
        // (on an error the global handler only drains the body, never keeps it).
        const agreementRow = await versionAgreement(versionId)
        if (!agreementRow) throw new HttpError(404, 'Agreement version not found.')
        assertCanMutateAgreement(actor, agreementRow)

        const file = await readUpload(request)
        if (file.size === 0) throw new HttpError(422, 'The file is empty.')
        if (file.size > ATTACHMENT_MAX_BYTES) {
          throw new HttpError(413, `The file is too large (at most ${ATTACHMENT_MAX_BYTES / (1024 * 1024)} MiB).`)
        }
        const bytes = new Uint8Array(await file.arrayBuffer())
        const sniffed = sniffAttachment(bytes)
        if ('problem' in sniffed) throw new HttpError(422, sniffed.problem)
        const named = checkFileName(file.name ?? '', sniffed.kind)
        if ('problem' in named) throw new HttpError(422, named.problem)
        const sha256 = sha256Hex(bytes)
        const mimeType = ATTACHMENT_TYPES[sniffed.kind].mimeType

        const attachmentId = await withTransaction(async ({ conn, tx }) => {
          const locked = await lockVersion(conn, versionId, await getLookupIds())
          assertCanMutateAgreement(actor, locked.agreementRow)
          const existing = await activeDuplicate(conn, versionId, sha256)
          if (existing != null) throw new HttpError(409, capitalised(duplicateMessage(existing)))
          // Stored only once the upload is known to be allowed; content-addressed,
          // so a retry or a concurrent upload of the same bytes writes the same file.
          const filePath = await storeBlob(bytes, sha256)
          const [inserted] = await onDuplicate(
            () =>
              conn.execute<ResultSetHeader>(
                `INSERT INTO agreement_attachment
                   (agreement_version_id, file_name, file_path, mime_type, size_bytes, sha256, uploaded_by_user_id, uploaded_at_UTC)
                 VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
                [versionId, named.fileName, filePath, mimeType, bytes.byteLength, sha256, actor.userAccountId],
              ),
            'This file is already attached to the version.',
          )
          await writeAudit(tx, 'agreement_attachment', inserted.insertId, 'CREATE', actor.userAccountId, null, {
            agreementVersionId: versionId,
            fileName: named.fileName,
            mimeType,
            sizeBytes: bytes.byteLength,
            sha256,
          })
          return inserted.insertId
        })
        set.status = 201
        return { agreementAttachmentId: attachmentId, ...(await getAttachments(versionId, actor, false)) }
      },
      // The handler reads the multipart body itself (one file, size and type checked).
      { parse: 'none' },
    )
    .get('/attachments/:attachmentId/download', async ({ params, authUser, set }) => {
      const actor = requireUser(authUser)
      const attachmentId = parseId(params.attachmentId)
      const rows = await queryRows(`${ATTACHMENT_SELECT} WHERE f.agreement_attachment_id = ?`, [attachmentId])
      if (!rows[0]) throw new HttpError(404, 'Attachment not found.')
      const attachment = toAttachment(rows[0])
      if (attachment.archivedAt) {
        const agreementRow = await versionAgreement(attachment.agreementVersionId)
        if (!agreementRow || !hasPermission(actor, agreementRow)) {
          throw new HttpError(403, 'Only administrators or members of the owning team can download archived attachments.')
        }
      }
      const kind = kindForMimeType(attachment.mimeType)
      const sha256 = attachment.sha256
      if (!kind || !isSha256Hex(sha256)) throw new HttpError(404, 'The attachment has no stored file.')
      const size = await storedSize(sha256)
      if (size == null || (attachment.sizeBytes != null && size !== attachment.sizeBytes)) {
        console.error(`${utcLogStamp()} attachment ${attachmentId}: stored file missing or wrong size`)
        throw new HttpError(404, 'The stored file is missing.')
      }
      return new Response(Bun.file(blobPath(sha256)), {
        status: 200,
        headers: {
          ...(set.headers as Record<string, string>),
          // Only the allowlisted type for the sniffed kind, never a stored free-text value.
          'content-type': ATTACHMENT_TYPES[kind].mimeType,
          'content-length': String(size),
          'content-disposition': contentDisposition(attachment.fileName),
          'x-content-type-options': 'nosniff',
          // Nothing in the response may run if it is ever opened directly.
          'content-security-policy': "default-src 'none'; sandbox",
          'cache-control': 'private, no-store',
          'access-control-expose-headers': 'content-disposition',
        },
      })
    })
    .post(
      '/attachments/:attachmentId/archive',
      async ({ params, body, authUser }) => {
        const actor = requireUser(authUser)
        const attachmentId = parseId(params.attachmentId)
        const versionId = await withTransaction(async ({ conn, tx }) => {
          const { versionId, attachment } = await lockAttachment(conn, attachmentId, actor)
          if (attachment.archivedAt) throw new HttpError(409, 'The attachment is already archived.')
          const reason = body?.reason?.trim() || null
          await conn.execute(
            'UPDATE agreement_attachment SET archived_at_UTC = UTC_TIMESTAMP(), archived_reason = ? WHERE agreement_attachment_id = ?',
            [reason, attachmentId],
          )
          await writeAudit(tx, 'agreement_attachment', attachmentId, 'ARCHIVE', actor.userAccountId, attachment, { archivedReason: reason })
          return versionId
        })
        return getAttachments(versionId, actor, true)
      },
      { body: ArchiveBody },
    )
    .post('/attachments/:attachmentId/restore', async ({ params, authUser }) => {
      const actor = requireUser(authUser)
      const attachmentId = parseId(params.attachmentId)
      const versionId = await withTransaction(async ({ conn, tx }) => {
        const { versionId, attachment } = await lockAttachment(conn, attachmentId, actor)
        if (!attachment.archivedAt) throw new HttpError(409, 'The attachment is not archived.')
        if (attachment.sha256) {
          const existing = await activeDuplicate(conn, versionId, attachment.sha256, attachmentId)
          if (existing != null) throw new HttpError(409, `Cannot restore: ${duplicateMessage(existing)}`)
        }
        await onDuplicate(
          () => conn.execute('UPDATE agreement_attachment SET archived_at_UTC = NULL, archived_reason = NULL WHERE agreement_attachment_id = ?', [attachmentId]),
          'Cannot restore: this file is already attached to the version.',
        )
        await writeAudit(tx, 'agreement_attachment', attachmentId, 'RESTORE', actor.userAccountId,
          { archivedAt: attachment.archivedAt, archivedReason: attachment.archivedReason }, null)
        return versionId
      })
      return getAttachments(versionId, actor, true)
    })
