#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# common.sh — shared names and helpers. Sourced by the other scripts; not run directly.
# Usage: scripts/common.sh -h
set -euo pipefail

PROJECT_NAME="application-ola-sla"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_ROOT}"

QUADLET_SRC="${PROJECT_ROOT}/quadlet"
SYSTEMD_DIR="${HOME}/.config/containers/systemd"
ENV_FILE="${PROJECT_ROOT}/.env"
ENV_EXAMPLE="${PROJECT_ROOT}/.env.example"
STALE_ENV="${SYSTEMD_DIR}/${PROJECT_NAME}.env"   # written by older versions of the scripts

# Label put on every image, container, pod and volume the repo creates.
LABEL_KEY="io.application-ola-sla.project"
LABEL="${LABEL_KEY}=${PROJECT_NAME}"

POD="${PROJECT_NAME}-pod"
LOCAL_IMAGE="localhost/${PROJECT_NAME}-dev:latest"
CONTAINERFILE="${PROJECT_ROOT}/Containerfile"
# Third-party images pulled for the repo (keep in sync with quadlet/*.container).
BASE_IMAGES=(
  "registry.access.redhat.com/ubi10/ubi-minimal:10.3"
  "docker.io/library/mariadb:11.4"
  "docker.io/library/phpmyadmin:5.2.3-apache"
)

WEB_PORT=10200
API_PORT=10201
PMA_PORT=10205

# Start order. Stop order is the reverse.
SERVICES_START=(
  "${PROJECT_NAME}-pod-pod.service"
  "${PROJECT_NAME}-db.service"
  "${PROJECT_NAME}-phpmyadmin.service"
  "${PROJECT_NAME}-dev.service"
  "${PROJECT_NAME}-api-dev.service"
  "${PROJECT_NAME}-web-dev.service"
)
SERVICES_STOP=()
for ((i = ${#SERVICES_START[@]} - 1; i >= 0; i--)); do SERVICES_STOP+=("${SERVICES_START[i]}"); done
# Oneshot units Quadlet generates from the .volume files (RemainAfterExit=yes). They must be
# stopped before their volume is removed, so the next start re-creates it with the project label.
VOLUME_SERVICES=("${PROJECT_NAME}-dev-volume.service" "${PROJECT_NAME}-db-volume.service" "${PROJECT_NAME}-attachments-volume.service")

CONTAINERS=(
  "${PROJECT_NAME}-web-dev" "${PROJECT_NAME}-api-dev" "${PROJECT_NAME}-dev"
  "${PROJECT_NAME}-phpmyadmin" "${PROJECT_NAME}-db"
)
# Quadlet prefixes named volumes with "systemd-".
# The attachments volume holds uploaded files (like the database, real data: only --purge removes it).
VOLUMES=("systemd-${PROJECT_NAME}-dev" "systemd-${PROJECT_NAME}-db" "systemd-${PROJECT_NAME}-attachments")
DEV_VOLUME="systemd-${PROJECT_NAME}-dev"
# Anchored match for every name this repo creates. Never match by substring: other
# stacks (e.g. job worktrees) may share the "application-ola-sla" prefix.
NAME_RE="^(systemd-)?${PROJECT_NAME}-(pod|pod-infra|infra|db|dev|api-dev|web-dev|phpmyadmin|attachments)$"

# Print the lines of stdin that are names owned by this repo.
own_names() { grep -E "${NAME_RE}" || true; }

# Unit files this repo installs: exactly the files in quadlet/.
unit_files() {
  local u
  for u in "${QUADLET_SRC}"/*; do echo "${SYSTEMD_DIR}/$(basename "${u}")"; done
}

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; RESET='\033[0m'

_tag="$(basename "${0:-common}" .sh)"
info()    { echo -e "${CYAN}[${_tag}]${RESET} $*"; }
success() { echo -e "${GREEN}[${_tag}]${RESET} $*"; }
warn()    { echo -e "${YELLOW}[${_tag}]${RESET} $*"; }
die()     { echo -e "${RED}[${_tag}] ERROR:${RESET} $*" >&2; exit 1; }

# handle_help <usage_fn> "$@" — print usage and exit when -h/--help is present.
handle_help() {
  local fn="$1"; shift
  local a
  for a in "$@"; do
    case "$a" in -h|--help) "$fn"; exit 0 ;; esac
  done
}

# require_no_args "$@" — reject unexpected arguments (after handle_help).
require_no_args() {
  [[ $# -eq 0 ]] || die "Unexpected argument: '$1' (see --help)"
}

check_prereqs() {
  command -v podman >/dev/null 2>&1 || die "podman not found"
  command -v systemctl >/dev/null 2>&1 || die "systemctl not found"
  [[ "$(podman info --format '{{.Host.Security.Rootless}}' 2>/dev/null)" == "true" ]] \
    || die "Podman must run rootless (do not use sudo)."
  systemctl --user show-environment >/dev/null 2>&1 \
    || die "No systemd user session available (systemctl --user failed)."
}

units_installed() {
  local f
  while IFS= read -r f; do [[ -f "${f}" ]] || return 1; done < <(unit_files)
}

print_urls() {
  echo ""
  echo -e "  ${BOLD}Web UI:${RESET}     http://127.0.0.1:${WEB_PORT}"
  echo -e "  ${BOLD}API:${RESET}        http://127.0.0.1:${API_PORT}"
  echo -e "  ${BOLD}Swagger:${RESET}    http://127.0.0.1:${API_PORT}/docs"
  echo -e "  ${BOLD}phpMyAdmin:${RESET} http://127.0.0.1:${PMA_PORT}"
  echo ""
}

# Copy every unit in quadlet/ to the unit dir, templating __PROJECT_ROOT__.
install_units() {
  [[ -d "${QUADLET_SRC}" ]] || die "Missing ${QUADLET_SRC}"
  mkdir -p "${SYSTEMD_DIR}"
  local unit
  for unit in "${QUADLET_SRC}"/*; do
    sed "s|__PROJECT_ROOT__|${PROJECT_ROOT}|g" "${unit}" > "${SYSTEMD_DIR}/$(basename "${unit}")"
  done
}

build_image() {
  info "Building ${LOCAL_IMAGE} ..."
  podman build --label "${LABEL}" -f "${CONTAINERFILE}" -t "${LOCAL_IMAGE}" "${PROJECT_ROOT}"
}

# The dev volume is a disposable copy of the workspace (re-synced from the image on
# every start). Drop it after an image rebuild so the new image's contents and
# ownership apply. The database volume is never touched. Fails if it is in use.
reset_workspace_volume() {
  systemctl --user stop "${PROJECT_NAME}-dev-volume.service" >/dev/null 2>&1 || true
  if podman volume exists "${DEV_VOLUME}" 2>/dev/null; then
    podman volume rm "${DEV_VOLUME}" >/dev/null 2>&1 \
      || die "Could not reset workspace volume ${DEV_VOLUME} (still in use?). Run scripts/stop.sh, check 'podman ps -a', then retry."
    info "Reset workspace volume ${DEV_VOLUME}"
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  echo "common.sh is sourced by the other scripts; it is not run directly."
  exit 0
fi
