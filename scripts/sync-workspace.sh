#!/usr/bin/env bash
set -euo pipefail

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
