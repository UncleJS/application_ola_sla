#!/usr/bin/env bash
# stop.sh — Gracefully stop all services in reverse dependency order.
set -euo pipefail

PROJECT_NAME="application-ola-sla"

# ── Colours ───────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

info()    { echo -e "${CYAN}[stop]${RESET} $*"; }
success() { echo -e "${GREEN}[stop]${RESET} $*"; }

# Reverse dependency order (apps first, infrastructure last)
SERVICES_STOP=(
  "${PROJECT_NAME}-web-dev.service"
  "${PROJECT_NAME}-api-dev.service"
  "${PROJECT_NAME}-dev.service"
  "${PROJECT_NAME}-phpmyadmin.service"
  "${PROJECT_NAME}-db.service"
  "${PROJECT_NAME}-pod-pod.service"
)

echo ""
echo -e "${BOLD}=== Stop: ${PROJECT_NAME} ===${RESET}"
echo ""

for svc in "${SERVICES_STOP[@]}"; do
  if systemctl --user stop "${svc}" >/dev/null 2>&1; then
    info "  ✓ stopped ${svc}"
  else
    info "  – skipped ${svc} (not active or not found)"
  fi
done

echo ""
success "All services stopped."
echo ""
echo -e "  Restart:   ${BOLD}scripts/start.sh${RESET}"
echo -e "  Rebuild:   ${BOLD}./dev.sh${RESET}"
echo -e "  Teardown:  ${BOLD}scripts/uninstall.sh --help${RESET}"
echo ""
