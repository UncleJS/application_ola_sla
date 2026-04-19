import { useState } from 'react'
import { useApp } from '../../context/AppContext'
import { cn } from '../../lib/utils'

interface ServiceMultiSelectProps {
  value: number[]
  onChange: (ids: number[]) => void
}

export function ServiceMultiSelect({ value, onChange }: ServiceMultiSelectProps) {
  const { bootstrap } = useApp()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const services: any[] = bootstrap?.masterData?.services ?? []
  const selected = new Set(value)

  const filtered = services.filter((s) =>
    s.serviceName.toLowerCase().includes(search.toLowerCase()),
  )

  function toggle(id: number) {
    if (selected.has(id)) {
      onChange(value.filter((v) => v !== id))
    } else {
      onChange([...value, id])
    }
  }

  const selectedLabels = services
    .filter((s) => selected.has(s.serviceId))
    .map((s) => s.serviceName)

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setOpen(false)
        }
      }}
    >
      <button
        type="button"
        className={cn(
          'w-full rounded-md border border-border bg-background-panel px-3 py-2 text-sm text-foreground text-left flex items-center justify-between focus:border-primary outline-none',
          open && 'border-primary',
        )}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={selectedLabels.length === 0 ? 'text-foreground/50' : ''}>
          {selectedLabels.length === 0
            ? 'Select services…'
            : selectedLabels.length === 1
              ? selectedLabels[0]
              : `${selectedLabels.length} services selected`}
        </span>
        <span className="text-xs text-foreground/50">▾</span>
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-full max-h-64 rounded-lg border border-border bg-background-panel shadow-xl overflow-hidden flex flex-col">
          <div className="p-2 border-b border-border">
            <input
              className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground placeholder:text-foreground/50 outline-none focus:border-primary"
              placeholder="Search services…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
          </div>
          <div className="overflow-y-auto flex-1">
            {filtered.length === 0 ? (
              <div className="px-4 py-3 text-sm text-foreground/50">No services found</div>
            ) : (
              filtered.map((s) => (
                <label
                  key={s.serviceId}
                  className="flex items-center gap-3 px-4 py-2 cursor-pointer hover:bg-background-elevated transition"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(s.serviceId)}
                    onChange={() => toggle(s.serviceId)}
                    className="accent-primary"
                  />
                  <span className="text-sm text-foreground">{s.serviceName}</span>
                </label>
              ))
            )}
          </div>
          {value.length > 0 && (
            <div className="border-t border-border px-4 py-2">
              <button
                type="button"
                className="text-xs text-foreground/60 hover:text-foreground transition"
                onMouseDown={(e) => { e.preventDefault(); onChange([]) }}
              >
                Clear all ({value.length})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
