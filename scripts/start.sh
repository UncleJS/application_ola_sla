#!/usr/bin/env bash
# start.sh — Start all services (assumes quadlets already registered by install.sh).
# Does NOT rebuild the image — use ./dev.sh for that.
set -euo pipefail

PROJECT_NAME="application-ola-sla"
SYSTEMD_DIR="${HOME}/.config/containers/systemd"

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

info()    { echo -e "${CYAN}[start]${RESET} $*"; }
success() { echo -e "${GREEN}[start]${RESET} $*"; }
die()     { echo -e "${RED}[start] ERROR:${RESET} $*" >&2; exit 1; }

echo ""
echo -e "${BOLD}=== Start: ${PROJECT_NAME} ===${RESET}"
echo ""

# ── Guard: quadlets must be installed ────────────────────────────────────────
INSTALLED=false
if ls "${SYSTEMD_DIR}"/application-ola-sla-*.container >/dev/null 2>&1 \
   || ls "${SYSTEMD_DIR}"/application-ola-sla-*.pod >/dev/null 2>&1; then
  INSTALLED=true
fi

$INSTALLED || die "Quadlet files not found in ${SYSTEMD_DIR}/\n  Run: scripts/install.sh"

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

info "Starting API dev server ..."
systemctl --user start "${PROJECT_NAME}-api-dev.service"

info "Starting Web dev server ..."
systemctl --user start "${PROJECT_NAME}-web-dev.service"

# ── Done ──────────────────────────────────────────────────────────────────────
echo ""
success "All services started."
echo ""
echo -e "  ${BOLD}Web UI:${RESET}     http://127.0.0.1:10200"
echo -e "  ${BOLD}API:${RESET}        http://127.0.0.1:10201"
echo -e "  ${BOLD}Swagger:${RESET}    http://127.0.0.1:10201/docs"
echo -e "  ${BOLD}phpMyAdmin:${RESET} http://127.0.0.1:10205"
echo ""
echo -e "  Stop:     ${BOLD}scripts/stop.sh${RESET}"
echo -e "  Status:   ${BOLD}scripts/status.sh${RESET}"
echo -e "  Logs:     ${BOLD}scripts/logs.sh --help${RESET}"
echo ""
