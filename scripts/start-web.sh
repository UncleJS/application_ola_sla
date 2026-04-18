#!/usr/bin/env bash
set -euo pipefail

cd /workspace
exec bun run --cwd /workspace/apps/web dev --host 0.0.0.0 --port "${WEB_PORT:-10200}"
