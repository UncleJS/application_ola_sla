// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { KeyboardEvent } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  addDays,
  addMonths,
  dateOnlyError,
  daysInMonth,
  formatDateParts,
  formatYearMonth,
  parseDateOnly,
  todayDateOnly,
  weekdayIndex,
  type DateParts,
} from '../../lib/format'
import { cn, sanitizeDateOnlyInput } from '../../lib/utils'

type Props = {
  value: string
  onChange: (value: string) => void
  id?: string
  name?: string
  className?: string
  disabled?: boolean
  required?: boolean
  /** Accessible name when there is no <label for> pointing at the input. */
  'aria-label'?: string
  /** Extra description ids (e.g. a hint). The error message id is added automatically. */
  'aria-describedby'?: string
}

const WEEKDAYS = [
  ['Mo', 'Monday'],
  ['Tu', 'Tuesday'],
  ['We', 'Wednesday'],
  ['Th', 'Thursday'],
  ['Fr', 'Friday'],
  ['Sa', 'Saturday'],
  ['Su', 'Sunday'],
] as const

/**
 * Strict date-only text field ("yyyy-MM-dd") with a custom calendar popover.
 * No native <input type="date">: browsers render those in the locale format.
 * Impossible dates (2026-02-30) are rejected via setCustomValidity, so the browser's
 * form validation and :user-invalid both see them.
 */
export function DateOnlyInput({ value, onChange, id, name, className, disabled, required, ...aria }: Props) {
  const autoId = useId()
  const inputId = id ?? autoId
  const errorId = `${inputId}-error`
  const popoverId = `${inputId}-calendar`
  const headingId = `${inputId}-calendar-heading`
  const inputRef = useRef<HTMLInputElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const [touched, setTouched] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)

  const error = dateOnlyError(value, required)
  const showError = touched && error !== ''

  useEffect(() => {
    inputRef.current?.setCustomValidity(error)
  }, [error])

  const initial = parseDateOnly(value) ?? parseDateOnly(todayDateOnly())!
  const [view, setView] = useState({ year: initial.year, month: initial.month })
  const [focused, setFocused] = useState<DateParts>(initial)

  useEffect(() => {
    const popover = popoverRef.current
    if (!popover) return
    function onToggle(event: Event) {
      const open = (event as ToggleEvent).newState === 'open'
      setCalendarOpen(open)
      if (open) {
        const start = parseDateOnly(value) ?? parseDateOnly(todayDateOnly())!
        setView({ year: start.year, month: start.month })
        setFocused(start)
      }
    }
    popover.addEventListener('toggle', onToggle)
    return () => popover.removeEventListener('toggle', onToggle)
  }, [value])

  // Keep keyboard focus on the active day while the calendar is open.
  useEffect(() => {
    if (!calendarOpen) return
    const target = popoverRef.current?.querySelector<HTMLButtonElement>(`[data-date="${formatDateParts(focused)}"]`)
    target?.focus()
  }, [calendarOpen, focused])

  function moveFocus(next: DateParts) {
    setFocused(next)
    setView({ year: next.year, month: next.month })
  }

  function pick(parts: DateParts) {
    onChange(formatDateParts(parts))
    setTouched(true)
    popoverRef.current?.hidePopover?.()
    inputRef.current?.focus()
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    const moves: Record<string, () => DateParts> = {
      ArrowLeft: () => addDays(focused, -1),
      ArrowRight: () => addDays(focused, 1),
      ArrowUp: () => addDays(focused, -7),
      ArrowDown: () => addDays(focused, 7),
      Home: () => addDays(focused, -weekdayIndex(focused)),
      End: () => addDays(focused, 6 - weekdayIndex(focused)),
      PageUp: () => {
        const m = addMonths(focused.year, focused.month, event.shiftKey ? -12 : -1)
        return { ...m, day: Math.min(focused.day, daysInMonth(m.year, m.month)) }
      },
      PageDown: () => {
        const m = addMonths(focused.year, focused.month, event.shiftKey ? 12 : 1)
        return { ...m, day: Math.min(focused.day, daysInMonth(m.year, m.month)) }
      },
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    moveFocus(move())
  }

  function shiftView(delta: number) {
    const m = addMonths(view.year, view.month, delta)
    setView(m)
    setFocused({ ...m, day: Math.min(focused.day, daysInMonth(m.year, m.month)) })
  }

  // Build the visible month as weeks of 7 cells (null = padding).
  const firstWeekday = weekdayIndex({ year: view.year, month: view.month, day: 1 })
  const total = daysInMonth(view.year, view.month)
  const cells: Array<number | null> = [...Array(firstWeekday).fill(null), ...Array.from({ length: total }, (_, i) => i + 1)]
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: Array<Array<number | null>> = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))

  const selected = parseDateOnly(value)
  const today = todayDateOnly()
  const describedBy = [aria['aria-describedby'], showError ? errorId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className={className}>
      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="yyyy-MM-dd"
          maxLength={10}
          value={value}
          disabled={disabled}
          required={required}
          aria-label={aria['aria-label']}
          aria-invalid={showError}
          aria-describedby={describedBy}
          onChange={(event) => onChange(sanitizeDateOnlyInput(event.target.value))}
          onBlur={() => setTouched(true)}
          onInvalid={() => setTouched(true)}
          className="w-full rounded-md border border-border bg-background-panel px-3 py-2 pr-12 font-mono text-sm text-foreground outline-none placeholder:text-foreground/75 focus:border-primary disabled:cursor-not-allowed disabled:opacity-60"
        />
        <button
          type="button"
          popoverTarget={popoverId}
          aria-controls={popoverId}
          aria-expanded={calendarOpen}
          aria-label={`Choose date${value ? `, selected ${value}` : ''}`}
          disabled={disabled}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border p-1 text-foreground hover:bg-muted disabled:opacity-60"
        >
          <CalendarDays aria-hidden="true" className="h-4 w-4" />
        </button>
        <div
          ref={popoverRef}
          id={popoverId}
          popover="auto"
          role="group"
          aria-labelledby={headingId}
          className="anchored-popover w-72"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <button type="button" onClick={() => shiftView(-1)} aria-label="Previous month" className="rounded p-1 text-foreground hover:bg-muted">
              <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            </button>
            <h2 id={headingId} aria-live="polite" className="font-mono text-sm font-semibold text-foreground">
              {formatYearMonth(view.year, view.month)}
            </h2>
            <button type="button" onClick={() => shiftView(1)} aria-label="Next month" className="rounded p-1 text-foreground hover:bg-muted">
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <table className="w-full border-collapse text-center text-sm" onKeyDown={onGridKeyDown}>
            <caption className="visually-hidden">Calendar for {formatYearMonth(view.year, view.month)}. Use the arrow keys to move between days.</caption>
            <thead>
              <tr>
                {WEEKDAYS.map(([short, full]) => (
                  <th key={short} scope="col" abbr={full} className="py-1 text-xs font-semibold text-foreground">
                    {short}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week, wi) => (
                <tr key={wi}>
                  {week.map((day, di) => {
                    if (day === null) return <td key={di} />
                    const parts = { year: view.year, month: view.month, day }
                    const iso = formatDateParts(parts)
                    const isSelected = selected !== null && formatDateParts(selected) === iso
                    const isFocused = formatDateParts(focused) === iso
                    return (
                      <td key={di} className="p-0.5">
                        <button
                          type="button"
                          data-date={iso}
                          tabIndex={isFocused ? 0 : -1}
                          aria-label={iso}
                          aria-pressed={isSelected}
                          aria-current={iso === today ? 'date' : undefined}
                          onClick={() => pick(parts)}
                          className={cn(
                            'h-8 w-8 rounded font-mono text-foreground hover:bg-muted',
                            iso === today && 'underline decoration-2 underline-offset-2',
                            isSelected && 'bg-primary text-primary-contrast hover:bg-primary-strong hover:text-primary-contrast',
                          )}
                        >
                          {day}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {showError && (
        <p id={errorId} className="mt-1 text-xs font-medium text-danger">{error}</p>
      )}
    </div>
  )
}
