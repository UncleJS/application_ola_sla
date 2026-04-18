#!/usr/bin/env bash
# uninstall.sh — Teardown with selectable levels.
# Each level includes all levels above it.
#
# Usage: scripts/uninstall.sh [LEVEL] [--force|-f]
#
#   --stop,       -s   Stop systemd services only
#   --containers, -c   + remove containers + quadlet unit files
#   --volumes,    -v   + delete named volumes  ⚠  DESTROYS DB DATA
#   --images,     -i   + remove local dev image
#   --all,        -a   Total scorched-earth teardown (all of the above)
#   --force,      -f   Skip confirmation prompts
set -euo pipefail

PROJECT_NAME="application-ola-sla"
SYSTEMD_DIR="${HOME}/.config/containers/systemd"
LOCAL_IMAGE="localhost/${PROJECT_NAME}-dev:latest"

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

info()    { echo -e "${CYAN}[uninstall]${RESET} $*"; }
success() { echo -e "${GREEN}[uninstall]${RESET} $*"; }
warn()    { echo -e "${YELLOW}[uninstall]${RESET} $*"; }
die()     { echo -e "${RED}[uninstall] ERROR:${RESET} $*" >&2; exit 1; }

# ── Resource lists ────────────────────────────────────────────────────────────
# Stop order = reverse of start order
SERVICES_STOP=(
  "${PROJECT_NAME}-web-dev.service"
  "${PROJECT_NAME}-api-dev.service"
  "${PROJECT_NAME}-dev.service"
  "${PROJECT_NAME}-phpmyadmin.service"
  "${PROJECT_NAME}-db.service"
  "${PROJECT_NAME}-pod-pod.service"
)

CONTAINERS=(
  "${PROJECT_NAME}-web-dev"
  "${PROJECT_NAME}-api-dev"
  "${PROJECT_NAME}-dev"
  "${PROJECT_NAME}-phpmyadmin"
  "${PROJECT_NAME}-db"
)

VOLUMES=(
  "systemd-${PROJECT_NAME}-dev"
  "systemd-${PROJECT_NAME}-db"
)

# ── Usage ─────────────────────────────────────────────────────────────────────
print_usage() {
  echo -e "${BOLD}Usage:${RESET} $(basename "$0") [LEVEL] [--force|-f]"
  echo ""
  echo -e "${BOLD}Teardown levels${RESET} (each includes all levels above it):"
  echo "  --stop,       -s   Stop systemd services only"
  echo "  --containers, -c   + remove containers + quadlet unit files"
  echo "  --volumes,    -v   + delete named volumes  ⚠  DESTROYS DB DATA"
  echo "  --images,     -i   + remove local dev image (${LOCAL_IMAGE})"
  echo "  --all,        -a   Total scorched-earth teardown"
  echo ""
  echo -e "${BOLD}Options:${RESET}"
  echo "  --force, -f        Skip confirmation prompts"
  echo "  --help,  -h        Show this help"
  echo ""
  echo -e "${BOLD}Examples:${RESET}"
  echo "  scripts/uninstall.sh --stop             # pause services"
  echo "  scripts/uninstall.sh --containers       # clean slate for reinstall"
  echo "  scripts/uninstall.sh --all --force      # nuke everything, no prompts"
}

# ── Flag parsing ──────────────────────────────────────────────────────────────
LEVEL=""
FORCE=false

for arg in "$@"; do
  case "$arg" in
    --stop|-s)       LEVEL="stop"       ;;
    --containers|-c) LEVEL="containers" ;;
    --volumes|-v)    LEVEL="volumes"    ;;
    --images|-i)     LEVEL="images"     ;;
    --all|-a)        LEVEL="all"        ;;
    --force|-f)      FORCE=true         ;;
    --help|-h)       print_usage; exit 0 ;;
    *) die "Unknown argument: '${arg}'\nRun with --help for usage." ;;
  esac
done

[[ -z "$LEVEL" ]] && { print_usage; exit 1; }

# ── Level comparison helper ───────────────────────────────────────────────────
# Returns 0 (true) if current LEVEL is >= the given level
LEVEL_ORDER=(stop containers volumes images all)

level_index() {
  local target="$1"
  for i in "${!LEVEL_ORDER[@]}"; do
    [[ "${LEVEL_ORDER[$i]}" == "$target" ]] && echo "$i" && return
  done
  echo "-1"
}

level_gte() {
  [[ $(level_index "$LEVEL") -ge $(level_index "$1") ]]
}

# ── Confirmation prompt ───────────────────────────────────────────────────────
confirm() {
  $FORCE && return 0
  echo ""
  echo -e "${YELLOW}  ⚠  WARNING: $1${RESET}"
  echo -n "  Continue? [y/N] "
  read -r reply
  echo ""
  [[ "$reply" =~ ^[Yy]$ ]] || { info "Aborted."; exit 0; }
}

# ── Summary header ────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}${RED}=== Uninstall: ${PROJECT_NAME} ===${RESET}"
echo -e "  Level:  ${BOLD}${LEVEL}${RESET}"
echo -e "  Force:  ${BOLD}${FORCE}${RESET}"
echo ""

# ═════════════════════════════════════════════════════════════════════════════
# LEVEL: stop — always runs
# ═════════════════════════════════════════════════════════════════════════════
info "Stopping services ..."
for svc in "${SERVICES_STOP[@]}"; do
  if systemctl --user stop "${svc}" >/dev/null 2>&1; then
    info "  ✓ stopped ${svc}"
  else
    info "  – skipped ${svc} (not active or not found)"
  fi
done

# ═════════════════════════════════════════════════════════════════════════════
# LEVEL: containers
# ═════════════════════════════════════════════════════════════════════════════
if level_gte containers; then
  echo ""
  info "Removing containers ..."
  for ctr in "${CONTAINERS[@]}"; do
    if podman rm -f "${ctr}" >/dev/null 2>&1; then
      info "  ✓ removed container ${ctr}"
    else
      info "  – skipped container ${ctr} (not found)"
    fi
  done

  info "Removing pod: ${PROJECT_NAME}-pod ..."
  if podman pod rm -f "${PROJECT_NAME}-pod" >/dev/null 2>&1; then
    info "  ✓ removed pod ${PROJECT_NAME}-pod"
  else
    info "  – skipped pod ${PROJECT_NAME}-pod (not found)"
  fi

  echo ""
  info "Removing quadlet unit files from ${SYSTEMD_DIR}/ ..."
  REMOVED_QUADLETS=0
  for pattern in \
    "${SYSTEMD_DIR}"/application-ola-sla-*.container \
    "${SYSTEMD_DIR}"/application-ola-sla-*.volume \
    "${SYSTEMD_DIR}"/application-ola-sla-*.pod; do
    if [[ -f "$pattern" ]]; then
      rm -f "$pattern"
      info "  ✓ removed $(basename "$pattern")"
      ((REMOVED_QUADLETS++)) || true
    fi
  done
  [[ $REMOVED_QUADLETS -eq 0 ]] && info "  – no quadlet files found"

  info "Reloading systemd user daemon ..."
  systemctl --user daemon-reload
fi

# ═════════════════════════════════════════════════════════════════════════════
# LEVEL: volumes
# ═════════════════════════════════════════════════════════════════════════════
if level_gte volumes; then
  confirm "This will permanently delete all named volumes, including the database. This CANNOT be undone."
  echo ""
  info "Removing volumes ..."
  for vol in "${VOLUMES[@]}"; do
    if podman volume rm -f "${vol}" >/dev/null 2>&1; then
      info "  ✓ removed volume ${vol}"
    else
      info "  – skipped volume ${vol} (not found)"
    fi
  done
fi

# ═════════════════════════════════════════════════════════════════════════════
# LEVEL: images
# ═════════════════════════════════════════════════════════════════════════════
if level_gte images; then
  echo ""
  info "Removing local dev image: ${LOCAL_IMAGE} ..."
  if podman rmi -f "${LOCAL_IMAGE}" >/dev/null 2>&1; then
    info "  ✓ removed ${LOCAL_IMAGE}"
  else
    info "  – skipped ${LOCAL_IMAGE} (not found)"
  fi
fi

# ── Done ──────────────────────────────────────────────────────────────────────
echo ""
success "Teardown complete  (level: ${LEVEL})"
echo ""

case "$LEVEL" in
  stop)
    info "Services are stopped. Restart: ${BOLD}scripts/start.sh${RESET}"
    ;;
  containers|volumes|images|all)
    info "To reinstall:  ${BOLD}scripts/install.sh${RESET}"
    ;;
esac
echo ""
