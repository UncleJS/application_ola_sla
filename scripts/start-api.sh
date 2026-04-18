#!/usr/bin/env bash
set -euo pipefail

cd /workspace

for _ in $(seq 1 60); do
  if bash -lc '</dev/tcp/127.0.0.1/3306' >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

exec bun run --cwd /workspace/apps/api dev
