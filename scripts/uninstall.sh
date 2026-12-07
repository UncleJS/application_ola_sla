#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# uninstall.sh — Remove everything the repo created, except volumes and Quadlet units by default.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  cat <<USAGE
Usage: scripts/uninstall.sh [--purge] [--remove-quadlets] [--force|-f] [-h|--help]

Default: stop services, reset failed units, remove containers, the pod, the built
image(s) + dangling labelled layers, pulled base images (unless in use), networks,
secrets and stray files under \$HOME. Volumes and Quadlet units are KEPT.

  --purge            also remove the named volumes (DESTROYS database data and uploaded attachments)
  --remove-quadlets  also remove the repo's units from ${SYSTEMD_DIR} + daemon-reload
  --volumes, -v      deprecated alias for --purge
  --force, -f        skip the confirmation prompt for --purge

--purge --remove-quadlets leaves nothing from the repo on the host (except the checkout).
Exits non-zero if anything that should be gone remains.
USAGE
}
handle_help usage "$@"

PURGE=false; RM_QUADLETS=false; FORCE=false
for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=true ;;
    --volumes|-v) warn "--volumes is deprecated; use --purge"; PURGE=true ;;
    --remove-quadlets) RM_QUADLETS=true ;;
    --force|-f) FORCE=true ;;
    *) die "Unknown option: '$arg' (see --help)" ;;
  esac
done

command -v podman >/dev/null 2>&1 || die "podman not found"
command -v systemctl >/dev/null 2>&1 || die "systemctl not found"

if $PURGE && ! $FORCE; then
  warn "--purge deletes volumes (database data and uploaded attachments): ${VOLUMES[*]}"
  read -r -p "Type 'yes' to continue: " ans
  [[ "$ans" == "yes" ]] || die "Aborted."
fi

KEPT=()

# 1. Stop services and clear failed state
info "Stopping services ..."
for svc in "${SERVICES_STOP[@]}" "${VOLUME_SERVICES[@]}"; do systemctl --user stop "$svc" >/dev/null 2>&1 || true; done
systemctl --user reset-failed "${SERVICES_STOP[@]}" "${VOLUME_SERVICES[@]}" >/dev/null 2>&1 || true

# 2. Containers (incl. build/init leftovers) and pod (incl. infra)
info "Removing containers and pod ..."
podman rm -f "${CONTAINERS[@]}" >/dev/null 2>&1 || true
mapfile -t ids < <(podman ps -a -q --filter "label=${LABEL}"; podman ps -a --external --format '{{.Names}}' 2>/dev/null | own_names)
if ((${#ids[@]})); then printf '%s\n' "${ids[@]}" | sort -u | xargs -r podman rm -f >/dev/null 2>&1 || true; fi
podman pod rm -f "${POD}" >/dev/null 2>&1 || true
mapfile -t pods < <(podman pod ls -q --filter "label=${LABEL}"; podman pod ls --format '{{.Name}}' | own_names)
if ((${#pods[@]})); then printf '%s\n' "${pods[@]}" | sort -u | xargs -r podman pod rm -f >/dev/null 2>&1 || true; fi

# 3. Built images, labelled/dangling layers, build cache
info "Removing built images ..."
podman rmi -f "${LOCAL_IMAGE}" >/dev/null 2>&1 || true
mapfile -t imgs < <(podman images -q --filter "label=${LABEL}")
if ((${#imgs[@]})); then printf '%s\n' "${imgs[@]}" | sort -u | xargs -r podman rmi -f >/dev/null 2>&1 || true; fi
podman image prune -f --filter "label=${LABEL}" >/dev/null 2>&1 || true
# No "podman builder prune": it would wipe every project's build cache, not just ours.

# 4. Base / third-party images, unless another container uses them
info "Removing pulled base images ..."
for img in "${BASE_IMAGES[@]}"; do
  if ! podman image exists "$img" 2>/dev/null; then continue; fi
  if [[ -n "$(podman ps -a -q --filter "ancestor=${img}" 2>/dev/null)" ]]; then
    warn "Skipped ${img}: still used by another container"
    KEPT+=("image ${img} (in use)")
  elif podman rmi "$img" >/dev/null 2>&1; then
    info "  removed ${img}"
  else
    warn "Skipped ${img}: could not remove (shared with another image)"
    KEPT+=("image ${img} (shared)")
  fi
done

# 5. Networks and secrets
info "Removing networks and secrets ..."
mapfile -t nets < <(podman network ls --format '{{.Name}}' | own_names; podman network ls -q --filter "label=${LABEL}")
if ((${#nets[@]})); then printf '%s\n' "${nets[@]}" | sort -u | xargs -r podman network rm -f >/dev/null 2>&1 || true; fi
mapfile -t secs < <(podman secret ls --format '{{.Name}}' 2>/dev/null | own_names)
if ((${#secs[@]})); then printf '%s\n' "${secs[@]}" | xargs -r podman secret rm >/dev/null 2>&1 || true; fi

# 6. Other files written under $HOME
rm -f "${STALE_ENV}"

# 7. Volumes (--purge)
if $PURGE; then
  info "Removing volumes ..."
  mapfile -t vols < <(podman volume ls --format '{{.Name}}' | own_names; podman volume ls -q --filter "label=${LABEL}")
  if ((${#vols[@]})); then printf '%s\n' "${vols[@]}" | sort -u | xargs -r podman volume rm -f >/dev/null 2>&1 || true; fi
else
  KEPT+=("volumes: $(podman volume ls --format '{{.Name}}' 2>/dev/null | own_names | tr '\n' ' ')(use --purge to remove)")
fi

# 8. Quadlet units (--remove-quadlets)
if $RM_QUADLETS; then
  info "Removing Quadlet units from ${SYSTEMD_DIR} ..."
  unit_files | xargs -r rm -f
  systemctl --user daemon-reload
  systemctl --user reset-failed "${SERVICES_STOP[@]}" "${VOLUME_SERVICES[@]}" >/dev/null 2>&1 || true
else
  KEPT+=("Quadlet units in ${SYSTEMD_DIR} (use --remove-quadlets to remove)")
fi

# 9. Leftover check
info "Checking for leftovers ..."
LEFT=()
# add() must run in this shell (not a pipeline subshell) so LEFT+= sticks: feed it via < <(...).
add() { while IFS= read -r l; do [[ -n "$l" ]] && LEFT+=("$1: $l"); done; return 0; }
add container < <(podman ps -a --external --format '{{.Names}}' | own_names)
add pod < <(podman pod ls --format '{{.Name}}' | own_names)
add image < <(podman images --format '{{.Repository}}:{{.Tag}}' | grep -Fx "${LOCAL_IMAGE}" || true)
add "labelled image" < <(podman images -q --filter "label=${LABEL}")
add network < <(podman network ls --format '{{.Name}}' | own_names)
add secret < <(podman secret ls --format '{{.Name}}' | own_names)
[[ -e "${STALE_ENV}" ]] && LEFT+=("file: ${STALE_ENV}")
if $PURGE; then add volume < <(podman volume ls --format '{{.Name}}' | own_names); fi
if $RM_QUADLETS; then
  # Loaded or active systemd units left behind once their unit files are gone.
  add "systemd unit" < <(systemctl --user list-units --all --plain --no-legend "${PROJECT_NAME}-*" 2>/dev/null \
    | awk '{print $1}' | grep -E "^${PROJECT_NAME}-(pod-pod|db|dev|api-dev|web-dev|phpmyadmin|db-volume|dev-volume|attachments-volume)\.service$" || true)
  while IFS= read -r f; do if [[ -e "$f" ]]; then LEFT+=("unit file: $f"); fi; done < <(unit_files)
fi

if ((${#KEPT[@]})); then
  echo ""; info "Kept:"; printf '  - %s\n' "${KEPT[@]}"
fi
if ((${#LEFT[@]})); then
  echo ""; warn "Leftovers that should be gone:"; printf '  - %s\n' "${LEFT[@]}"
  exit 1
fi
success "Uninstall complete; no leftovers."
