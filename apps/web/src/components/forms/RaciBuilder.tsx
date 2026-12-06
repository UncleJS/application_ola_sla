// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { X } from 'lucide-react'
import { useApp } from '../../context/useApp'
import type { RaciRowDraft, StakeholderType, RaciRoleCode } from '../../lib/raci'
import { newRaciRow } from '../../lib/raci'
import { Button } from '../ui/Button'
import { Select } from '../ui/Select'
import { Input } from '../ui/Input'

interface RaciBuilderProps {
  draft: RaciRowDraft[]
  onChange: (draft: RaciRowDraft[]) => void
  onSave: () => Promise<void>
  busy: boolean
  canEdit?: boolean
}

export function RaciBuilder({ draft, onChange, onSave, busy, canEdit = true }: RaciBuilderProps) {
  const { entityOptions } = useApp()

  function addRow() {
    onChange([...draft, newRaciRow()])
  }

  function removeRow(idx: number) {
    onChange(draft.filter((_, i) => i !== idx))
  }

  function updateRow(idx: number, patch: Partial<RaciRowDraft>) {
    const next = [...draft]
    next[idx] = { ...next[idx], ...patch }
    if (patch.stakeholderType) next[idx].entityId = ''
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {draft.length === 0 ? (
        <p className="text-xs text-foreground">
          No RACI rows yet. Add one below. (At least one Accountable (A) required to submit for review.)
        </p>
      ) : (
        draft.map((row, idx) => (
          <div key={row.rowKey} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background p-2">
            {/* Role */}
            <Select
              className="w-14 text-xs"
              value={row.roleCode}
              aria-label={`Row ${idx + 1} RACI role`}
              disabled={!canEdit}
              onChange={(e) => updateRow(idx, { roleCode: e.target.value as RaciRoleCode })}
            >
              <option value="R">R</option>
              <option value="A">A</option>
              <option value="C">C</option>
              <option value="I">I</option>
            </Select>

            {/* Stakeholder type */}
            <Select
              className="w-32 text-xs"
              value={row.stakeholderType}
              aria-label={`Row ${idx + 1} stakeholder type`}
              disabled={!canEdit}
              onChange={(e) => updateRow(idx, { stakeholderType: e.target.value as StakeholderType })}
            >
              <option value="team">Team</option>
              <option value="client">Client</option>
              <option value="supplier">Supplier</option>
            </Select>

            {/* Entity */}
            <Select
              className="min-w-[140px] flex-1 text-xs"
              value={row.entityId}
              aria-label={`Row ${idx + 1} stakeholder`}
              disabled={!canEdit}
              onChange={(e) => updateRow(idx, { entityId: e.target.value })}
            >
              <option value="">Select…</option>
              {entityOptions(row.stakeholderType).map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </Select>

            {/* Notes */}
            <Input
              className="min-w-[100px] flex-1 text-xs"
              value={row.notes}
              placeholder="Notes (optional)"
              aria-label={`Row ${idx + 1} notes (optional)`}
              disabled={!canEdit}
              onChange={(e) => updateRow(idx, { notes: e.target.value })}
            />

            {/* Remove — hidden when read-only */}
            {canEdit && (
              <button
                type="button"
                className="shrink-0 rounded-md border border-danger bg-danger/10 p-1.5 text-foreground hover:bg-danger/20"
                onClick={() => removeRow(idx)}
                aria-label={`Remove RACI row ${idx + 1}`}
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))
      )}

      <div className="flex items-center gap-2 pt-1">
        {canEdit && (
          <>
            <button
              type="button"
              className="rounded-md border border-border bg-background-elevated px-3 py-1.5 text-xs text-foreground hover:bg-muted"
              onClick={addRow}
            >
              + Add row
            </button>
            <Button
              type="button"
              className="text-xs"
              disabled={busy || draft.length === 0}
              onClick={() => void onSave()}
            >
              Save RACI
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
