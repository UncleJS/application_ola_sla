#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# status.sh — Overview of all project services, containers, volumes, and images.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  echo "Usage: scripts/status.sh [-h|--help]"
  echo "Shows services, containers, volumes, images and endpoints for ${PROJECT_NAME}."
}
handle_help usage "$@"; require_no_args "$@"

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; DIM='\033[2m'; RESET='\033[0m'

SERVICES=(
  "${PROJECT_NAME}-pod-pod.service"
  "${PROJECT_NAME}-db.service"
  "${PROJECT_NAME}-phpmyadmin.service"
  "${PROJECT_NAME}-dev.service"
  "${PROJECT_NAME}-api-dev.service"
  "${PROJECT_NAME}-web-dev.service"
)

echo ""
echo -e "${BOLD}=== ${PROJECT_NAME} — Status ===${RESET}"

# ── Services ──────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}Services${RESET}"
printf "  ${DIM}%-52s %s${RESET}\n" "UNIT" "STATUS"
printf "  ${DIM}%-52s %s${RESET}\n" "$(printf '%.0s─' {1..52})" "──────"

POD_ACTIVE=false
ALL_ACTIVE=true

for svc in "${SERVICES[@]}"; do
  status="$(systemctl --user is-active "${svc}" 2>/dev/null || echo "inactive")"
  case "$status" in
    active)   color="${GREEN}"; icon="●" ;;
    activating) color="${YELLOW}"; icon="◌"; ALL_ACTIVE=false ;;
    failed)   color="${RED}";   icon="✗"; ALL_ACTIVE=false ;;
    *)        color="${YELLOW}"; icon="○"; ALL_ACTIVE=false ;;
  esac
  printf "  ${color}%s${RESET} %-50s ${color}%s${RESET}\n" "$icon" "${svc}" "${status}"
  [[ "${svc}" == *"-pod-pod.service" && "$status" == "active" ]] && POD_ACTIVE=true
done

# ── Containers ────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}Containers${RESET}"

CONTAINER_OUTPUT="$(podman ps -a --filter "label=${LABEL}" \
  --format "table {{.Names}}\t{{.Status}}\t{{.Image}}" 2>/dev/null)"

if [[ -n "$CONTAINER_OUTPUT" ]]; then
  while IFS= read -r line; do
    # Colour header differently
    if echo "$line" | grep -q "^NAMES"; then
      echo -e "  ${DIM}${line}${RESET}"
    elif echo "$line" | grep -qi "up"; then
      echo -e "  ${GREEN}${line}${RESET}"
    elif echo "$line" | grep -qi "exited\|dead"; then
      echo -e "  ${RED}${line}${RESET}"
    else
      echo -e "  ${YELLOW}${line}${RESET}"
    fi
  done <<< "$CONTAINER_OUTPUT"
else
  echo -e "  ${DIM}(no containers found)${RESET}"
fi

# ── Volumes ───────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}Volumes${RESET}"

VOLS="$(podman volume ls --format "{{.Name}}" 2>/dev/null | own_names)"
if [[ -n "$VOLS" ]]; then
  while IFS= read -r vol; do
    MP="$(podman volume inspect "${vol}" --format "{{.Mountpoint}}" 2>/dev/null || true)"
    # du may exit non-zero on unreadable files (rootless subuids) yet still print a total.
    SIZE="$( { [[ -n "$MP" ]] && du -sh "$MP" 2>/dev/null || true; } | cut -f1 | head -n1)"
    [[ -n "$SIZE" ]] || SIZE="?"
    printf "  ${CYAN}●${RESET} %-45s %s\n" "${vol}" "${SIZE}"
  done <<< "$VOLS"
else
  echo -e "  ${DIM}(no project volumes found)${RESET}"
fi

# ── Images ────────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}Images${RESET}"

IMAGE_OUTPUT="$(podman images "localhost/${PROJECT_NAME}-dev" \
  --format "table {{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}" 2>/dev/null)"

# The "table" format always prints a header line; more than one line means images exist.
if [[ "$(printf '%s\n' "$IMAGE_OUTPUT" | grep -c .)" -gt 1 ]]; then
  while IFS= read -r line; do
    if echo "$line" | grep -q "^REPOSITORY"; then
      echo -e "  ${DIM}${line}${RESET}"
    else
      echo -e "  ${CYAN}${line}${RESET}"
    fi
  done <<< "$IMAGE_OUTPUT"
else
  echo -e "  ${DIM}(local dev image not found — run: scripts/install.sh)${RESET}"
fi

# ── Endpoints ─────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}Endpoints${RESET}"

if $POD_ACTIVE; then
  echo -e "  ${GREEN}●${RESET} Web UI      http://127.0.0.1:10200"
  echo -e "  ${GREEN}●${RESET} API         http://127.0.0.1:10201"
  echo -e "  ${GREEN}●${RESET} Swagger     http://127.0.0.1:10201/docs"
  echo -e "  ${GREEN}●${RESET} OpenAPI     http://127.0.0.1:10201/openapi.json"
  echo -e "  ${GREEN}●${RESET} phpMyAdmin  http://127.0.0.1:10205"
else
  echo -e "  ${DIM}(pod not running — start with: scripts/start.sh)${RESET}"
fi

# ── Quick commands ────────────────────────────────────────────────────────────
echo ""
echo -e "${DIM}  start.sh │ stop.sh │ logs.sh [service] [-f] │ restart.sh │ build.sh │ ./dev.sh (rebuild) │ uninstall.sh --help${RESET}"
echo ""
