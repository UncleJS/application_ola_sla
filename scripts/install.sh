#!/usr/bin/env bash
# install.sh — First-time setup: register quadlets, build image, start all services.
# Run from anywhere; paths are resolved relative to this script's location.
set -euo pipefail

PROJECT_NAME="application-ola-sla"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SYSTEMD_DIR="${HOME}/.config/containers/systemd"
STALE_ENV="${SYSTEMD_DIR}/${PROJECT_NAME}.env"
LOCAL_IMAGE="localhost/${PROJECT_NAME}-dev:latest"

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

info()    { echo -e "${CYAN}[install]${RESET} $*"; }
success() { echo -e "${GREEN}[install]${RESET} $*"; }
warn()    { echo -e "${YELLOW}[install]${RESET} $*"; }
die()     { echo -e "${RED}[install] ERROR:${RESET} $*" >&2; exit 1; }

echo ""
echo -e "${BOLD}=== Install: ${PROJECT_NAME} ===${RESET}"
echo ""

# ── Guards ────────────────────────────────────────────────────────────────────
[[ -f "${PROJECT_ROOT}/.env" ]] \
  || die "Missing repo-local .env\n  Fix: cp ${PROJECT_ROOT}/.env.example ${PROJECT_ROOT}/.env"

[[ -f "${STALE_ENV}" ]] \
  && die "Stale host env file detected: ${STALE_ENV}\n  Remove it: rm \"${STALE_ENV}\""

# Check if quadlets are already installed
ALREADY_INSTALLED=false
if ls "${SYSTEMD_DIR}"/application-ola-sla-*.container >/dev/null 2>&1 \
   || ls "${SYSTEMD_DIR}"/application-ola-sla-*.pod >/dev/null 2>&1; then
  ALREADY_INSTALLED=true
fi

if $ALREADY_INSTALLED; then
  warn "Quadlets already present in ${SYSTEMD_DIR}."
  warn "To reinstall cleanly: scripts/uninstall.sh --containers && scripts/install.sh"
  warn "To rebuild without reinstalling: ./dev.sh"
  exit 1
fi

# ── Copy quadlets ─────────────────────────────────────────────────────────────
info "Copying quadlet files → ${SYSTEMD_DIR}/"
mkdir -p "${SYSTEMD_DIR}"
# Template the repo location into the quadlets so the project works from any path.
for unit in "${PROJECT_ROOT}/.quadlet"/application-ola-sla-*; do
  sed "s|__PROJECT_ROOT__|${PROJECT_ROOT}|g" "${unit}" > "${SYSTEMD_DIR}/$(basename "${unit}")"
done

# ── Build dev image ───────────────────────────────────────────────────────────
info "Building dev image: ${LOCAL_IMAGE} ..."
podman build -f "${PROJECT_ROOT}/Containerfile.dev" -t "${LOCAL_IMAGE}" "${PROJECT_ROOT}"

# ── Systemd daemon reload ─────────────────────────────────────────────────────
info "Reloading systemd user daemon ..."
systemctl --user daemon-reload

# ── Start services in dependency order ───────────────────────────────────────
info "Starting pod ..."
systemctl --user start "${PROJECT_NAME}-pod-pod.service"

info "Starting database ..."
systemctl --user start "${PROJECT_NAME}-db.service"

info "Starting phpMyAdmin ..."
systemctl --user start "${PROJECT_NAME}-phpmyadmin.service"

info "Starting toolbox container ..."
systemctl --user start "${PROJECT_NAME}-dev.service"

info "Waiting for toolbox container to become ready (up to 30s) ..."
for i in $(seq 1 30); do
  if podman exec "${PROJECT_NAME}-dev" true >/dev/null 2>&1; then
    info "  toolbox ready (${i}s)"
    break
  fi
  [[ $i -eq 30 ]] && die "Toolbox container did not become ready within 30s.\n  Check: journalctl --user -u ${PROJECT_NAME}-dev.service"
  sleep 1
done

info "Syncing workspace and installing dependencies ..."
podman exec "${PROJECT_NAME}-dev" bash -lc \
  '/opt/bootstrap/workspace/scripts/sync-workspace.sh true && cd /workspace && bun install'

info "Starting API dev server ..."
systemctl --user start "${PROJECT_NAME}-api-dev.service"

info "Starting Web dev server ..."
systemctl --user start "${PROJECT_NAME}-web-dev.service"

# ── Done ──────────────────────────────────────────────────────────────────────
echo ""
success "Installation complete!"
echo ""
echo -e "  ${BOLD}Web UI:${RESET}     http://127.0.0.1:10200"
echo -e "  ${BOLD}API:${RESET}        http://127.0.0.1:10201"
echo -e "  ${BOLD}Swagger:${RESET}    http://127.0.0.1:10201/docs"
echo -e "  ${BOLD}phpMyAdmin:${RESET} http://127.0.0.1:10205"
echo ""
echo -e "  Rebuild anytime with: ${BOLD}./dev.sh${RESET}"
echo -e "  Teardown:             ${BOLD}scripts/uninstall.sh --help${RESET}"
echo ""
