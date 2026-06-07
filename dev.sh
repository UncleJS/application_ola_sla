#!/usr/bin/env bash
set -euo pipefail

PROJECT_NAME="application-ola-sla"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SYSTEMD_DIR="${HOME}/.config/containers/systemd"
STALE_ENV="${HOME}/.config/containers/systemd/${PROJECT_NAME}.env"

if [[ ! -f "${PROJECT_ROOT}/.env" ]]; then
  echo "ERROR: Missing repo-local .env — run: cp .env.example .env"
  exit 1
fi

if [[ -f "${STALE_ENV}" ]]; then
  echo "ERROR: Stale host env file detected: ${STALE_ENV}"
  echo "Remove it: rm \"${STALE_ENV}\""
  exit 1
fi

mkdir -p "${SYSTEMD_DIR}"
# Template the repo location into the quadlets so the project works from any path.
for unit in "${PROJECT_ROOT}/.quadlet"/*; do
  sed "s|__PROJECT_ROOT__|${PROJECT_ROOT}|g" "${unit}" > "${SYSTEMD_DIR}/$(basename "${unit}")"
done

systemctl --user stop \
  ${PROJECT_NAME}-web-dev.service \
  ${PROJECT_NAME}-api-dev.service \
  ${PROJECT_NAME}-dev.service \
  ${PROJECT_NAME}-phpmyadmin.service \
  ${PROJECT_NAME}-db.service \
  ${PROJECT_NAME}-pod-pod.service >/dev/null 2>&1 || true

podman pod rm -f "${PROJECT_NAME}-pod" >/dev/null 2>&1 || true
podman rm -f \
  ${PROJECT_NAME}-web-dev \
  ${PROJECT_NAME}-api-dev \
  ${PROJECT_NAME}-dev \
  ${PROJECT_NAME}-phpmyadmin \
  ${PROJECT_NAME}-db >/dev/null 2>&1 || true
podman volume rm -f ${PROJECT_NAME}-dev >/dev/null 2>&1 || true
podman volume rm -f systemd-${PROJECT_NAME}-dev >/dev/null 2>&1 || true
# NOTE: DB volume (systemd-${PROJECT_NAME}-db) is intentionally NOT removed here.
# Deleting it would destroy all database data. The DB volume persists across rebuilds.

podman build -f "${PROJECT_ROOT}/Containerfile.dev" -t "localhost/${PROJECT_NAME}-dev:latest" "${PROJECT_ROOT}"

systemctl --user daemon-reload
systemctl --user start ${PROJECT_NAME}-pod-pod.service
systemctl --user restart ${PROJECT_NAME}-db.service || systemctl --user start ${PROJECT_NAME}-db.service
systemctl --user restart ${PROJECT_NAME}-phpmyadmin.service || systemctl --user start ${PROJECT_NAME}-phpmyadmin.service
systemctl --user restart ${PROJECT_NAME}-dev.service || systemctl --user start ${PROJECT_NAME}-dev.service

for _ in $(seq 1 30); do
  if podman exec ${PROJECT_NAME}-dev true >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

podman exec ${PROJECT_NAME}-dev bash -lc '/opt/bootstrap/workspace/scripts/sync-workspace.sh true && cd /workspace && bun install'

systemctl --user restart ${PROJECT_NAME}-api-dev.service || systemctl --user start ${PROJECT_NAME}-api-dev.service
systemctl --user restart ${PROJECT_NAME}-web-dev.service || systemctl --user start ${PROJECT_NAME}-web-dev.service

echo "Dev stack rebuilt and restarted."
