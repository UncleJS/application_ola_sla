#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# restart.sh — Stop, then start.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  cat <<USAGE
Usage: scripts/restart.sh [-h|--help]

Runs scripts/stop.sh and then scripts/start.sh.
USAGE
}
handle_help usage "$@"; require_no_args "$@"

"${SCRIPT_DIR}/stop.sh"
"${SCRIPT_DIR}/start.sh"
