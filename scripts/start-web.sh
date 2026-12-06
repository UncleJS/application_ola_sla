#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: start-web.sh  (runs INSIDE the container: starts the Vite dev server on WEB_PORT)"
  exit 0
fi

cd /workspace
exec bun run --cwd /workspace/apps/web dev --host 0.0.0.0 --port "${WEB_PORT:-10200}"
