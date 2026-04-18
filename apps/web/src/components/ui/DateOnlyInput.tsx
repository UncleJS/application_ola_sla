import { useId, useRef } from 'react'
import { cn, sanitizeDateOnlyInput } from '../../lib/utils'

type Props = {
  value: string
  onChange: (value: string) => void
  id?: string
  name?: string
  className?: string
  disabled?: boolean
}

export function DateOnlyInput({ value, onChange, id, name, className, disabled }: Props) {
  const autoId = useId()
  const inputId = id ?? autoId
  const pickerRef = useRef<HTMLInputElement>(null)

  function openPicker() {
    const picker = pickerRef.current as (HTMLInputElement & { showPicker?: () => void }) | null
    if (!picker) return
    if (typeof picker.showPicker === 'function') {
      picker.showPicker()
      return
    }
    picker.focus()
    picker.click()
  }

  return (
    <div className={cn('relative', className)}>
      <input
        id={inputId}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="yyyy-mm-dd"
        pattern="\d{4}-\d{2}-\d{2}"
        maxLength={10}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(sanitizeDateOnlyInput(event.target.value))}
        className="w-full rounded-md border border-border bg-background-panel px-3 py-2 pr-12 font-mono text-sm text-foreground outline-none placeholder:text-foreground/70 focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
      />
      <button
        type="button"
        onClick={openPicker}
        aria-label="Open date picker"
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border px-2 py-1 text-xs text-foreground"
      >
        📅
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''}
        onChange={(event) => onChange(event.target.value)}
        className="absolute h-0 w-0 opacity-0"
      />
    </div>
  )
}
