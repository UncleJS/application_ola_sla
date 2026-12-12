// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/** Statuses a version can only reach through approval, except RETIRED (see wasApproved). */
export const APPROVED_STATUSES = new Set(['APPROVED', 'ACTIVE', 'SUPERSEDED', 'RETIRED'])

/**
 * Whether a version's content went through approval. RETIRED is reachable
 * from DRAFT, UNDER_REVIEW and REJECTED too, so for it only an approval date
 * proves the version was approved.
 */
export function wasApproved(statusCode: string, approvalDate: Date | string | null | undefined): boolean {
  if (!APPROVED_STATUSES.has(statusCode)) return false
  return statusCode !== 'RETIRED' || approvalDate != null
}
