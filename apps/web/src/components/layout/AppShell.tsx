// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { Suspense, useEffect, useId, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, KeyRound, LogOut, Menu, X } from 'lucide-react'
import { useApp } from '../../context/useApp'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { cn } from '../../lib/utils'
import { ToastProvider } from '../feedback/Toast'
import { ThemeToggle } from './ThemeToggle'
import { ChangePasswordDialog } from './ChangePasswordDialog'
import { LicenseFooter } from './LicenseFooter'

const MASTER_LINKS = [
  { label: 'Users', to: '/master/users' },
  { label: 'Clients', to: '/master/clients' },
  { label: 'Business Units', to: '/master/business-units' },
  { label: 'Client Areas', to: '/master/client-areas' },
  { label: 'Teams', to: '/master/teams' },
  { label: 'Suppliers', to: '/master/suppliers' },
  { label: 'Service Categories', to: '/master/service-categories' },
  { label: 'Services', to: '/master/services' },
  { label: 'Measure Categories', to: '/master/measure-categories' },
  { label: 'Measurement Units', to: '/master/measurement-units' },
  { label: 'Measurement Frequencies', to: '/master/measurement-frequencies' },
]

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn('block rounded-md px-3 py-2 text-sm font-medium text-foreground hover:bg-background-elevated', isActive && 'bg-background-elevated')

function PageFallback() {
  return <p className="text-sm text-foreground" role="status">Loading…</p>
}

/**
 * Layout route for every signed-in page: header with the primary navigation, global error
 * banner, the routed page (<Outlet/>) and the license footer. It stays mounted across
 * navigations, so only the page content changes.
 */
export function AppShell() {
  const { user, logout, error, setError } = useApp()
  const navigate = useNavigate()
  const location = useLocation()
  const isWide = useMediaQuery('(width >= 48rem)')
  const menuId = useId()
  const masterId = useId()
  const menuRef = useRef<HTMLUListElement>(null)
  const masterRef = useRef<HTMLUListElement>(null)
  const [masterOpen, setMasterOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)

  // Close the open menus after navigating.
  useEffect(() => {
    masterRef.current?.hidePopover?.()
    if (!isWide) menuRef.current?.hidePopover?.()
  }, [location.pathname, isWide])

  // aria-expanded follows the native popover state.
  useEffect(() => {
    const master = masterRef.current
    const menu = menuRef.current
    const onMaster = (e: Event) => setMasterOpen((e as ToggleEvent).newState === 'open')
    const onMenu = (e: Event) => setMenuOpen((e as ToggleEvent).newState === 'open')
    master?.addEventListener('toggle', onMaster)
    menu?.addEventListener('toggle', onMenu)
    return () => {
      master?.removeEventListener('toggle', onMaster)
      menu?.removeEventListener('toggle', onMenu)
    }
  }, [isWide])

  function handleLogout() {
    logout()
    navigate('/login')
  }

  const onMasterPage = location.pathname.startsWith('/master/')

  return (
    <ToastProvider>
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        <header className="flex items-center justify-between gap-2 border-b border-border bg-background-panel px-3 py-3 sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3 sm:gap-6">
            <Link to="/dashboard" className="min-w-0 truncate whitespace-nowrap text-base font-bold text-foreground">
              Agreement&nbsp;Management
            </Link>
            <nav className="site-nav" aria-label="Primary">
              {!isWide && (
                <button
                  type="button"
                  popoverTarget={menuId}
                  aria-controls={menuId}
                  aria-expanded={menuOpen}
                  className="inline-flex items-center gap-2 rounded-md border border-border bg-background-elevated px-3 py-1.5 text-sm text-foreground hover:bg-muted"
                >
                  {menuOpen ? <X aria-hidden="true" className="h-4 w-4" /> : <Menu aria-hidden="true" className="h-4 w-4" />}
                  <span className="sr-only sm:not-sr-only">Menu</span>
                </button>
              )}
              {/* One list for both layouts: a popover below md, an inline row above it. */}
              <ul
                key={isWide ? 'wide' : 'narrow'}
                ref={menuRef}
                id={menuId}
                className="site-menu list-none"
                popover={isWide ? undefined : 'auto'}
              >
                <li><NavLink to="/dashboard" className={navLinkClass}>Dashboard</NavLink></li>
                <li><NavLink to="/agreements" end={false} className={navLinkClass}>Agreements</NavLink></li>
                <li>
                  <button
                    type="button"
                    popoverTarget={masterId}
                    aria-controls={masterId}
                    aria-expanded={masterOpen}
                    className={cn(
                      'flex w-full items-center gap-1 rounded-md px-3 py-2 text-sm font-medium text-foreground hover:bg-background-elevated',
                      onMasterPage && 'bg-background-elevated underline decoration-primary decoration-2 underline-offset-[0.35em]',
                    )}
                  >
                    Master Data
                    <ChevronDown aria-hidden="true" className="h-3 w-3" />
                  </button>
                  <ul ref={masterRef} id={masterId} popover="auto" className="anchored-popover w-56 list-none">
                    {MASTER_LINKS.map((link) => (
                      <li key={link.to}>
                        <NavLink to={link.to} className={navLinkClass}>{link.label}</NavLink>
                      </li>
                    ))}
                  </ul>
                </li>
                <li><NavLink to="/audit" className={navLinkClass}>Audit</NavLink></li>
              </ul>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemeToggle />
            {user && (
              <>
                <button
                  type="button"
                  onClick={() => setPasswordOpen(true)}
                  title="Change password"
                  className="inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-muted"
                >
                  <KeyRound aria-hidden="true" className="h-4 w-4" />
                  <span className="sr-only sm:not-sr-only">{user.fullName}</span>
                  <span className="sr-only">: change password</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-2 rounded-md border border-border bg-background-elevated px-3 py-1.5 text-sm text-foreground hover:bg-muted"
                >
                  <LogOut aria-hidden="true" className="h-4 w-4 sm:hidden" />
                  <span className="sr-only sm:not-sr-only">Sign out</span>
                </button>
              </>
            )}
          </div>
        </header>

        {error && (
          <div role="alert" className="flex items-start justify-between gap-4 border-b border-danger bg-danger/10 px-6 py-3">
            <p className="text-sm text-foreground">{error}</p>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="shrink-0 rounded p-1 text-foreground hover:bg-muted"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        )}

        <main className="flex-1 px-6 py-6">
          <Suspense fallback={<PageFallback />}>
            <Outlet />
          </Suspense>
        </main>

        <LicenseFooter />
      </div>
      <ChangePasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </ToastProvider>
  )
}
