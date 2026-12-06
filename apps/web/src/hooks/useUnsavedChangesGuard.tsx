// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useCallback, useEffect, useRef } from 'react'
import { useBlocker, useLocation } from 'react-router-dom'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'

/**
 * Warns before unsaved changes are lost: the browser's own prompt on reload/close
 * (beforeunload), and a ConfirmDialog on in-app navigation (react-router useBlocker).
 * Render the returned `guard` element in the page. Call `bypass()` right before a
 * navigation that follows a successful save (state updates are not committed yet then).
 * The bypass is one-shot: it is cleared once the navigation commits (path change),
 * when `dirty` changes, and on unmount, so later edits are guarded again.
 */
export function useUnsavedChangesGuard(dirty: boolean, message = 'You have unsaved changes. Leave this page and discard them?') {
  const bypassRef = useRef(false)
  const bypass = useCallback(() => { bypassRef.current = true }, [])
  const { pathname } = useLocation()

  useEffect(() => {
    bypassRef.current = false
    return () => { bypassRef.current = false }
  }, [dirty, pathname])

  useEffect(() => {
    if (!dirty) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => dirty && !bypassRef.current && currentLocation.pathname !== nextLocation.pathname,
  )

  const guard = (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      title="Discard unsaved changes?"
      message={message}
      confirmLabel="Leave page"
      cancelLabel="Stay"
      danger
      onConfirm={() => blocker.proceed?.()}
      onCancel={() => blocker.reset?.()}
    />
  )
  return { guard, bypass }
}
