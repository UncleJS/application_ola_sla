// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import type { ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { ToastContext, type ToastTone } from './toastContext'

type ToastState = { id: number; message: string; tone: ToastTone }


const TONE_CLASSES: Record<ToastTone, string> = {
  success: 'border-primary',
  error: 'border-danger',
  info: 'border-info',
}

const TONE_LABEL: Record<ToastTone, string> = {
  success: 'Success',
  error: 'Error',
  info: 'Notice',
}

type AriaNotifyDocument = Document & { ariaNotify?: (message: string, options?: { priority?: 'normal' | 'high' }) => void }

/**
 * Persistent toast notifications: one popover="manual" region (stays open until closed or
 * timed out), announced with document.ariaNotify() where available and through an
 * aria-live region (present from first render) everywhere else.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null)
  const [liveText, setLiveText] = useState('')
  const popoverRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nextId = useRef(1)
  const hasAriaNotify = typeof document !== 'undefined' && typeof (document as AriaNotifyDocument).ariaNotify === 'function'

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }

  const dismiss = useCallback(() => {
    clearTimer()
    setToast(null)
  }, [])

  const notify = useCallback((message: string, tone: ToastTone = 'success', durationMs = 6000) => {
    clearTimer()
    const id = nextId.current++
    setToast({ id, message, tone })
    const announcement = `${TONE_LABEL[tone]}: ${message}`
    const doc = document as AriaNotifyDocument
    if (typeof doc.ariaNotify === 'function') {
      doc.ariaNotify(announcement, { priority: tone === 'error' ? 'high' : 'normal' })
    } else {
      // Clear first so repeating the same text is announced again.
      setLiveText('')
      requestAnimationFrame(() => setLiveText(announcement))
    }
    if (tone !== 'error' && durationMs > 0) {
      timerRef.current = setTimeout(() => setToast((current) => (current?.id === id ? null : current)), durationMs)
    }
  }, [])

  useEffect(() => clearTimer, [])

  useEffect(() => {
    const el = popoverRef.current
    if (!el) return
    const isOpen = el.matches(':popover-open')
    if (toast && !isOpen) el.showPopover?.()
    if (!toast && isOpen) el.hidePopover?.()
  }, [toast])

  const value = useMemo(() => ({ notify, dismiss }), [notify, dismiss])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        ref={popoverRef}
        popover="manual"
        role="region"
        aria-label="Notifications"
        className={cn('toast border-l-4', toast ? TONE_CLASSES[toast.tone] : '')}
      >
        {toast && (
          <div className="flex items-start gap-3">
            <p className="flex-1 text-sm text-foreground">
              <strong className="font-semibold">{TONE_LABEL[toast.tone]}: </strong>
              {toast.message}
            </p>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Close notification"
              className="rounded p-1 text-foreground hover:bg-muted"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
      {!hasAriaNotify && (
        <div aria-live="polite" aria-atomic="true" className="visually-hidden">{liveText}</div>
      )}
    </ToastContext.Provider>
  )
}
