import { useState, useRef, useEffect } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useApp } from '../../context/AppContext'
import { cn } from '../../lib/utils'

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

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout, error, setError } = useApp()
  const navigate = useNavigate()
  const [masterOpen, setMasterOpen] = useState(false)
  const masterRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (masterRef.current && !masterRef.current.contains(e.target as Node)) {
        setMasterOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  function handleLogout() {
    logout()
    navigate('/login')
  }

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    cn('px-3 py-2 rounded-md text-sm font-medium transition hover:bg-background-elevated', isActive ? 'bg-background-elevated text-foreground' : 'text-foreground')

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top Nav */}
      <header className="border-b border-border bg-background-panel px-6 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link to="/dashboard" className="text-base font-bold text-foreground whitespace-nowrap shrink-0">
            Agreement&nbsp;Management
          </Link>
          <nav className="hidden md:flex items-center gap-1">
            <NavLink to="/dashboard" className={navLinkClass}>Dashboard</NavLink>
            <NavLink to="/agreements" className={({ isActive }: { isActive: boolean }) => navLinkClass({ isActive })}>Agreements</NavLink>

            {/* Master Data dropdown */}
            <div className="relative" ref={masterRef}>
              <button
                className={cn('px-3 py-2 rounded-md text-sm font-medium transition hover:bg-background-elevated text-foreground flex items-center gap-1', masterOpen && 'bg-background-elevated')}
                onClick={() => setMasterOpen((v) => !v)}
              >
                Master Data
                <span className="text-xs">▾</span>
              </button>
              {masterOpen && (
                <div className="absolute left-0 top-full mt-1 z-50 w-52 rounded-lg border border-border bg-background-panel shadow-lg py-1">
                  {MASTER_LINKS.map((link) => (
                    <Link
                      key={link.to}
                      to={link.to}
                      className="block px-4 py-2 text-sm text-foreground hover:bg-background-elevated transition"
                      onClick={() => setMasterOpen(false)}
                    >
                      {link.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <NavLink to="/audit" className={navLinkClass}>Audit</NavLink>
          </nav>
        </div>

        {user && (
          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:block text-sm text-foreground/80">{user.fullName}</span>
            <button
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-md border border-border bg-background-elevated text-sm text-foreground hover:brightness-110 transition"
            >
              Sign out
            </button>
          </div>
        )}
      </header>

      {/* Global error banner */}
      {error && (
        <div className="bg-red-950 border-b border-red-700 px-6 py-3 flex items-start justify-between gap-4">
          <p className="text-sm text-foreground">{error}</p>
          <button onClick={() => setError(null)} className="text-sm text-foreground/70 hover:text-foreground shrink-0">✕</button>
        </div>
      )}

      {/* Page content — full width */}
      <main className="px-6 py-6">
        {children}
      </main>
    </div>
  )
}
