// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import React from 'react'
import ReactDOM from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { AppProvider } from './context/AppContext'
import { App } from './App'
import './index.css'

// Load the popover polyfill only where the Popover API is missing.
if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  void import('@oddbird/popover-polyfill')
}

// A data router (not <BrowserRouter>) so pages can use useBlocker for unsaved-changes guards.
// All real routes live in <App/> as descendant <Routes>.
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <AppProvider>
        <App />
      </AppProvider>
    ),
  },
])

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
)
