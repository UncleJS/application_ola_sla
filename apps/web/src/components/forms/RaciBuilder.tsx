import { useApp } from '../../context/AppContext'
import type { RaciRowDraft, StakeholderType, RaciRoleCode } from '../../context/AppContext'
import { newRaciRow } from '../../context/AppContext'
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
        <p className="text-xs text-foreground/50">
          No RACI rows yet. Add one below. (At least one Accountable (A) required to submit for review.)
        </p>
      ) : (
        draft.map((row, idx) => (
          <div key={row.rowKey} className="flex flex-wrap items-center gap-2 rounded-md border border-border/40 bg-background/40 p-2">
            {/* Role */}
            <Select
              className="w-14 text-xs"
              value={row.roleCode}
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
              disabled={!canEdit}
              onChange={(e) => updateRow(idx, { stakeholderType: e.target.value as StakeholderType })}
            >
              <option value="user">User</option>
              <option value="team">Team</option>
              <option value="client">Client</option>
              <option value="supplier">Supplier</option>
            </Select>

            {/* Entity */}
            <Select
              className="min-w-[140px] flex-1 text-xs"
              value={row.entityId}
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
              disabled={!canEdit}
              onChange={(e) => updateRow(idx, { notes: e.target.value })}
            />

            {/* Remove — hidden when read-only */}
            {canEdit && (
              <button
                type="button"
                className="shrink-0 rounded-md border border-red-800/50 bg-red-900/30 px-2 py-1 text-xs text-foreground hover:brightness-110"
                onClick={() => removeRow(idx)}
              >
                ✕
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
              className="rounded-md border border-border bg-background-elevated px-3 py-1.5 text-xs text-foreground hover:brightness-110 transition"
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
