#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# stop.sh — Stop all services (apps first, pod last).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  cat <<USAGE
Usage: scripts/stop.sh [-h|--help]

Stops the web, API, toolbox, phpMyAdmin, MariaDB and pod services. Data volumes are kept.
USAGE
}
handle_help usage "$@"; require_no_args "$@"

for svc in "${SERVICES_STOP[@]}"; do
  if systemctl --user stop "${svc}" >/dev/null 2>&1; then
    info "stopped ${svc}"
  else
    info "skipped ${svc} (not found)"
  fi
done
success "All services stopped."
