#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# dev.sh — Rebuild and restart after source changes: stop, install (build + units), start.
# The toolbox container re-syncs the workspace from the image on every start
# (scripts/sync-workspace.sh via scripts/start-dev.sh).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/scripts/common.sh"

usage() {
  cat <<USAGE
Usage: ./dev.sh [-h|--help]

Equivalent to: scripts/stop.sh && scripts/install.sh && scripts/start.sh
USAGE
}
handle_help usage "$@"; require_no_args "$@"

"${SCRIPT_DIR}/stop.sh"
"${SCRIPT_DIR}/install.sh"
"${SCRIPT_DIR}/start.sh"
