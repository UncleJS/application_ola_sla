#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: sync-workspace.sh COMMAND...  (runs INSIDE the container: replaces /workspace from /opt/bootstrap/workspace, keeping node_modules, then execs COMMAND)"
  exit 0
fi

mkdir -p /workspace

shopt -s dotglob nullglob

for entry in /workspace/*; do
  if [[ "$(basename "$entry")" == "node_modules" ]]; then
    continue
  fi
  rm -rf "$entry"
done

tar --exclude='node_modules' -C /opt/bootstrap/workspace -cf - . | tar -C /workspace -xf -

exec "$@"
