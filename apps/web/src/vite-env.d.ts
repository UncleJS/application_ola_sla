// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the API, e.g. http://127.0.0.1:10201. Defaults to that value when unset. */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
