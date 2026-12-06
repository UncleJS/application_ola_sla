#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: start-api.sh  (runs INSIDE the container: waits for MariaDB on 127.0.0.1:3306, then starts the API dev server)"
  exit 0
fi

cd /workspace

for _ in $(seq 1 60); do
  if bash -lc '</dev/tcp/127.0.0.1/3306' >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

exec bun run --cwd /workspace/apps/api dev
