#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# start.sh — Start the pod and all services, then print the URLs.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  cat <<USAGE
Usage: scripts/start.sh [-h|--help]

Starts the pod, MariaDB, phpMyAdmin, toolbox, API and web services (units must be
installed with scripts/install.sh). Prints the URLs on 127.0.0.1.
USAGE
}
handle_help usage "$@"; require_no_args "$@"

check_prereqs
units_installed || die "Quadlet units not installed in ${SYSTEMD_DIR}. Run: scripts/install.sh"

for svc in "${SERVICES_START[@]}"; do
  info "Starting ${svc} ..."
  systemctl --user start "${svc}"
done

success "All services started."
print_urls
