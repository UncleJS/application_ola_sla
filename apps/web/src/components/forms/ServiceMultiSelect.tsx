// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useApp } from '../../context/useApp'
import { cn } from '../../lib/utils'

interface ServiceMultiSelectProps {
  value: number[]
  onChange: (ids: number[]) => void
  /** id of the visible label element that names this control. */
  labelledBy?: string
  disabled?: boolean
}

/**
 * Multi-select for services: a trigger button that opens a popover="auto" panel with a
 * search box, a checkbox list and a keyboard-accessible "Clear all". The popover gives
 * light dismiss and Esc for free.
 */
export function ServiceMultiSelect({ value, onChange, labelledBy, disabled }: ServiceMultiSelectProps) {
  const { bootstrap } = useApp()
  const panelId = useId()
  const searchId = useId()
  const summaryId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const services = bootstrap?.masterData?.services ?? []
  const selected = new Set(value)

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const onToggle = (e: Event) => {
      const isOpen = (e as ToggleEvent).newState === 'open'
      setOpen(isOpen)
      if (isOpen) requestAnimationFrame(() => document.getElementById(searchId)?.focus())
    }
    panel.addEventListener('toggle', onToggle)
    return () => panel.removeEventListener('toggle', onToggle)
  }, [searchId])

  const filtered = services.filter((s) => s.serviceName.toLowerCase().includes(search.toLowerCase()))

  function toggle(id: number) {
    onChange(selected.has(id) ? value.filter((v) => v !== id) : [...value, id])
  }

  const selectedLabels = services.filter((s) => selected.has(s.serviceId)).map((s) => s.serviceName)
  const summary = selectedLabels.length === 0
    ? 'Select services…'
    : selectedLabels.length === 1 ? selectedLabels[0] : `${selectedLabels.length} services selected`

  return (
    <div>
      <button
        type="button"
        popoverTarget={panelId}
        aria-controls={panelId}
        aria-expanded={open}
        aria-labelledby={[labelledBy, summaryId].filter(Boolean).join(' ')}
        disabled={disabled}
        className={cn(
          'flex w-full items-center justify-between rounded-md border border-border bg-background-panel px-3 py-2 text-left text-sm text-foreground outline-none focus:border-primary disabled:opacity-60',
          open && 'border-primary',
        )}
      >
        <span id={summaryId}>{summary}</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4" />
      </button>

      <div ref={panelRef} id={panelId} popover="auto" className="anchored-popover flex w-80 max-w-[calc(100dvw-2rem)] flex-col p-0">
        <div className="border-b border-border p-2">
          <label htmlFor={searchId} className="visually-hidden">Search services</label>
          <input
            id={searchId}
            type="search"
            className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground outline-none placeholder:text-foreground/75 focus:border-primary"
            placeholder="Search services…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <fieldset className="max-h-64 overflow-y-auto">
          <legend className="visually-hidden">Services</legend>
          {filtered.length === 0 ? (
            <p className="px-4 py-3 text-sm text-foreground">No services found</p>
          ) : (
            filtered.map((s) => (
              <label key={s.serviceId} className="flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-background">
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
        </fieldset>
        {value.length > 0 && (
          <div className="border-t border-border px-4 py-2">
            <button
              type="button"
              className="rounded text-xs text-foreground underline underline-offset-2 hover:decoration-2"
              onClick={() => onChange([])}
            >
              Clear all ({value.length})
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
