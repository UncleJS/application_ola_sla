// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { X } from 'lucide-react'
import { useApp } from '../../context/useApp'
import type { PartyRowDraft, PartyType } from '../../lib/parties'
import { PARTY_STAKEHOLDER, PARTY_TYPE_LABELS, newPartyRow } from '../../lib/parties'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'

interface PartyBuilderProps {
  draft: PartyRowDraft[]
  onChange: (draft: PartyRowDraft[]) => void
  onSave: () => Promise<void>
  busy: boolean
  canEdit?: boolean
  /** Enables Save for an empty list when the saved list is not empty (clearing all parties). */
  dirty?: boolean
}

/** Named parties and signatories of a version: client, supplier or team, each with a role. */
export function PartyBuilder({ draft, onChange, onSave, busy, canEdit = true, dirty = false }: PartyBuilderProps) {
  const { entityOptions } = useApp()
  // Locked while a save runs: the saved list replaces the draft when it returns.
  const locked = !canEdit || busy

  function updateRow(idx: number, patch: Partial<PartyRowDraft>) {
    const next = [...draft]
    next[idx] = { ...next[idx], ...patch }
    if (patch.partyType) next[idx].entityId = ''
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {draft.length === 0 ? (
        <p className="text-xs text-foreground">
          No parties yet. Add the client, supplier or team that signs or is named in this agreement.
        </p>
      ) : (
        draft.map((row, idx) => (
          <div key={row.rowKey} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background p-2">
            <Select
              className="w-28 text-xs"
              value={row.partyType}
              aria-label={`Party ${idx + 1} type`}
              disabled={locked}
              onChange={(e) => updateRow(idx, { partyType: e.target.value as PartyType })}
            >
              {(Object.keys(PARTY_TYPE_LABELS) as PartyType[]).map((type) => (
                <option key={type} value={type}>{PARTY_TYPE_LABELS[type]}</option>
              ))}
            </Select>

            <Select
              className="min-w-[140px] flex-1 text-xs"
              value={row.entityId}
              aria-label={`Party ${idx + 1} ${PARTY_TYPE_LABELS[row.partyType].toLowerCase()}`}
              disabled={locked}
              onChange={(e) => updateRow(idx, { entityId: e.target.value })}
            >
              <option value="">Select…</option>
              {(() => {
                const options = entityOptions(PARTY_STAKEHOLDER[row.partyType])
                // An archived client/supplier/team is not in the master data list: keep it visible.
                const missing = row.entityId && !options.some((opt) => opt.id === row.entityId)
                return (
                  <>
                    {missing && (
                      <option value={row.entityId} disabled>
                        {PARTY_STAKEHOLDER[row.partyType]}#{row.entityId} (archived)
                      </option>
                    )}
                    {options.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </>
                )
              })()}
            </Select>

            <Input
              className="min-w-[120px] flex-1 text-xs"
              value={row.roleLabel}
              placeholder="Role, e.g. Customer"
              aria-label={`Party ${idx + 1} role`}
              disabled={locked}
              onChange={(e) => updateRow(idx, { roleLabel: e.target.value })}
            />

            <Input
              className="min-w-[100px] flex-1 text-xs"
              value={row.notes}
              placeholder="Notes (optional)"
              aria-label={`Party ${idx + 1} notes (optional)`}
              disabled={locked}
              onChange={(e) => updateRow(idx, { notes: e.target.value })}
            />

            {canEdit && (
              <button
                type="button"
                className="shrink-0 rounded-md border border-danger bg-danger/10 p-1.5 text-foreground hover:bg-danger/20"
                disabled={busy}
                onClick={() => onChange(draft.filter((_, i) => i !== idx))}
                aria-label={`Remove party ${idx + 1}`}
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))
      )}

      {canEdit && (
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            className="rounded-md border border-border bg-background-elevated px-3 py-1.5 text-xs text-foreground hover:bg-muted"
            disabled={busy}
            onClick={() => onChange([...draft, newPartyRow()])}
          >
            + Add party
          </button>
          <Button type="button" className="text-xs" disabled={busy || !dirty} onClick={() => void onSave()}>
            Save parties
          </Button>
        </div>
      )}
    </div>
  )
}
