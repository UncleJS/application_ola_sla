#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# logs.sh — View journalctl + podman logs for one or all project services.
#
# Usage: scripts/logs.sh [service] [-f|--follow] [-n|--lines N]
#
# Services (short names):
#   pod   →  application-ola-sla-pod-pod.service
#   db    →  application-ola-sla-db.service          / container: application-ola-sla-db
#   pma   →  application-ola-sla-phpmyadmin.service  / container: application-ola-sla-phpmyadmin
#   dev   →  application-ola-sla-dev.service         / container: application-ola-sla-dev
#   api   →  application-ola-sla-api-dev.service     / container: application-ola-sla-api-dev
#   web   →  application-ola-sla-web-dev.service     / container: application-ola-sla-web-dev
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; RESET='\033[0m'

die()  { echo -e "${RED}[logs] ERROR:${RESET} $*" >&2; exit 1; }
info() { echo -e "${CYAN}[logs]${RESET} $*"; }

# ── Service/container maps ────────────────────────────────────────────────────
declare -A UNIT_MAP=(
  [pod]="${PROJECT_NAME}-pod-pod.service"
  [db]="${PROJECT_NAME}-db.service"
  [pma]="${PROJECT_NAME}-phpmyadmin.service"
  [dev]="${PROJECT_NAME}-dev.service"
  [api]="${PROJECT_NAME}-api-dev.service"
  [web]="${PROJECT_NAME}-web-dev.service"
)

declare -A CONTAINER_MAP=(
  [pod]=""                              # pod itself has no single container
  [db]="${PROJECT_NAME}-db"
  [pma]="${PROJECT_NAME}-phpmyadmin"
  [dev]="${PROJECT_NAME}-dev"
  [api]="${PROJECT_NAME}-api-dev"
  [web]="${PROJECT_NAME}-web-dev"
)

ALL_SERVICES=(pod db pma dev api web)   # ordered: infra first
CONTAINER_SERVICES=(db pma dev api web) # services that have a named container

# ── Usage ─────────────────────────────────────────────────────────────────────
print_usage() {
  echo -e "${BOLD}Usage:${RESET} $(basename "$0") [service] [-f|--follow] [-n|--lines N]"
  echo ""
  echo -e "${BOLD}Services${RESET} (short names):"
  echo "  pod   — pod unit (journalctl only)"
  echo "  db    — MariaDB"
  echo "  pma   — phpMyAdmin"
  echo "  dev   — toolbox container"
  echo "  api   — API dev server"
  echo "  web   — Web dev server"
  echo "  (omit to show all)"
  echo ""
  echo -e "${BOLD}Options:${RESET}"
  echo "  -f, --follow        Tail/follow output (live)"
  echo "  -n N, --lines N     Number of lines to show (default: 50)"
  echo "  -h, --help          Show this help"
  echo ""
  echo -e "${BOLD}Examples:${RESET}"
  echo "  scripts/logs.sh                  # last 50 lines from all services"
  echo "  scripts/logs.sh api -f           # follow API logs"
  echo "  scripts/logs.sh db -n 100        # last 100 lines from DB"
  echo "  scripts/logs.sh web -f -n 20     # follow last 20 web lines"
}

# ── Argument parsing ──────────────────────────────────────────────────────────
SERVICE=""
FOLLOW=false
LINES=50

while [[ $# -gt 0 ]]; do
  case "$1" in
    -f|--follow)
      FOLLOW=true; shift ;;
    -n|--lines)
      [[ -n "${2:-}" ]] || die "--lines requires a number argument"
      [[ "$2" =~ ^[0-9]+$ ]] || die "--lines value must be a positive integer"
      LINES="$2"; shift 2 ;;
    --help|-h)
      print_usage; exit 0 ;;
    -*)
      die "Unknown flag: '$1'\nRun with --help for usage." ;;
    *)
      [[ -n "${UNIT_MAP[$1]+_}" ]] \
        || die "Unknown service: '${1}'\nValid: pod db pma dev api web\nRun with --help for usage."
      SERVICE="$1"; shift ;;
  esac
done

# ── Helpers ───────────────────────────────────────────────────────────────────
separator() {
  local label="$1"
  local width=70
  local pad=$(( (width - ${#label} - 4) / 2 ))
  local line
  line="$(printf '%.0s━' $(seq 1 $pad))"
  echo ""
  echo -e "${BOLD}${CYAN}${line} ${label} ${line}${RESET}"
  echo ""
}

journal_flags() {
  local flags=("--no-pager" "-n" "${LINES}")
  $FOLLOW && flags+=("-f")
  echo "${flags[@]}"
}

podman_flags() {
  local flags=("-n" "${LINES}")
  $FOLLOW && flags+=("-f")
  echo "${flags[@]}"
}

show_journal() {
  local unit="$1"
  # shellcheck disable=SC2046
  journalctl --user -u "${unit}" $(journal_flags) 2>/dev/null \
    || echo -e "${DIM}  (no journal entries found for ${unit})${RESET}"
}

show_podman() {
  local ctr="$1"
  if podman container exists "${ctr}" 2>/dev/null; then
    # shellcheck disable=SC2046
    podman logs $(podman_flags) "${ctr}" 2>/dev/null \
      || echo -e "${DIM}  (no logs available for container ${ctr})${RESET}"
  else
    echo -e "${DIM}  (container '${ctr}' not found or not running)${RESET}"
  fi
}

show_service_logs() {
  local name="$1"
  local unit="${UNIT_MAP[$name]}"
  local ctr="${CONTAINER_MAP[$name]}"

  separator "${name} — journalctl (${unit})"
  show_journal "${unit}"

  if [[ -n "$ctr" ]]; then
    separator "${name} — podman logs (${ctr})"
    show_podman "${ctr}"
  fi
}

# ── Main ──────────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}=== ${PROJECT_NAME} — Logs ===${RESET}"

if $FOLLOW; then
  echo -e "${DIM}  lines: ${LINES} | follow: yes${RESET}"
else
  echo -e "${DIM}  lines: ${LINES} | follow: no${RESET}"
fi

if [[ -n "$SERVICE" ]]; then
  # ── Single service ─────────────────────────────────────────────────────────
  show_service_logs "$SERVICE"

else
  # ── All services ───────────────────────────────────────────────────────────
  # journalctl can interleave all units natively — much cleaner for follow mode
  separator "ALL SERVICES — journalctl (interleaved)"

  ALL_UNITS=()
  for name in "${ALL_SERVICES[@]}"; do
    ALL_UNITS+=("-u" "${UNIT_MAP[$name]}")
  done

  # shellcheck disable=SC2046
  journalctl --user "${ALL_UNITS[@]}" $(journal_flags) 2>/dev/null \
    || echo -e "${DIM}  (no journal entries found)${RESET}"

  # Individual podman logs — skip follow mode here to avoid terminal chaos;
  # advise user to follow a specific service instead.
  if $FOLLOW; then
    echo ""
    info "Tip: journalctl above is following all services."
    info "For per-container podman logs, run: $(basename "$0") <service> -f"
  else
    for name in "${CONTAINER_SERVICES[@]}"; do
      ctr="${CONTAINER_MAP[$name]}"
      separator "${name} — podman logs (${ctr})"
      show_podman "${ctr}"
    done
  fi
fi

echo ""
