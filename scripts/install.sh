#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# install.sh — Check prerequisites, ensure .env, build images, install Quadlet units, daemon-reload.
# Idempotent: safe to re-run. Does not start the services (use scripts/start.sh).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  cat <<USAGE
Usage: scripts/install.sh [-h|--help]

  1. Checks rootless podman and the systemd user session
  2. Creates .env from .env.example if missing, with random secrets
  3. Builds the image (${LOCAL_IMAGE})
  4. Copies quadlet/* to ${SYSTEMD_DIR} (templating __PROJECT_ROOT__)
  5. Runs systemctl --user daemon-reload
USAGE
}
handle_help usage "$@"; require_no_args "$@"

echo -e "\n${BOLD}=== Install: ${PROJECT_NAME} ===${RESET}\n"
check_prereqs

if [[ ! -f "${ENV_FILE}" ]]; then
  [[ -f "${ENV_EXAMPLE}" ]] || die "Missing .env and .env.example"
  cp "${ENV_EXAMPLE}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  # Replace each distinct change_me_* placeholder with its own random value.
  # Identical placeholders (e.g. DB_PASSWORD / MARIADB_PASSWORD) get the same value.
  for placeholder in $(grep -o 'change_me_[A-Za-z0-9_]*' "${ENV_FILE}" | sort -u); do
    secret="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-44)a1"
    sed -i "s/${placeholder}/${secret}/g" "${ENV_FILE}"
  done
  warn "Created .env from .env.example with random secrets. The initial admin password is ADMIN_PASSWORD in .env."
fi

if [[ -f "${STALE_ENV}" ]]; then
  warn "Stale host env file found: ${STALE_ENV} (removing)"
  rm -f "${STALE_ENV}"
fi

# Stop a running stack so the workspace volume can be reset for the new image.
for svc in "${SERVICES_STOP[@]}"; do systemctl --user stop "${svc}" >/dev/null 2>&1 || true; done
build_image
reset_workspace_volume

info "Installing Quadlet units -> ${SYSTEMD_DIR}/"
install_units
systemctl --user daemon-reload

success "Installed. Next: scripts/start.sh"
