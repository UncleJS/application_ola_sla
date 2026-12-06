#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# build.sh — Build or rebuild the dev image (${LOCAL_IMAGE}).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() {
  cat <<USAGE
Usage: scripts/build.sh [-h|--help]

Builds localhost/${PROJECT_NAME}-dev:latest from Containerfile. Running containers
keep the old image until restarted (scripts/restart.sh).
USAGE
}
handle_help usage "$@"; require_no_args "$@"

check_prereqs
build_image
success "Image built."
