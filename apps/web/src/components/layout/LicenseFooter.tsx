// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/** Site-wide license footer, shown once on every page (AppShell and LoginPage). */
export function LicenseFooter() {
  return (
    <footer className="border-t border-border bg-background-panel px-6 py-4 text-center text-xs text-foreground">
      © 2026 UncleJS — Licensed under{' '}
      <a
        href="https://www.gnu.org/licenses/agpl-3.0.txt"
        className="underline decoration-primary underline-offset-2 hover:decoration-2"
        rel="license noopener"
        target="_blank"
      >
        AGPL-3.0-or-later
      </a>
    </footer>
  )
}
