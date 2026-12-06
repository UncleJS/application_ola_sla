#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# start-dev.sh — Runs INSIDE the toolbox container: sync workspace, bun install, signal ready, idle.
set -euo pipefail

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: start-dev.sh  (container entrypoint; syncs /workspace, runs bun install, creates /workspace/.ready)"
  exit 0
fi

/opt/bootstrap/workspace/scripts/sync-workspace.sh true
cd /workspace
bun install
touch /workspace/.ready
exec sleep infinity
