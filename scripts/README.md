# Operations Scripts

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](../LICENSE)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![Podman](https://img.shields.io/badge/containers-Podman%20rootless-892ca0?logo=podman&logoColor=white)](https://podman.io)
[![Shell](https://img.shields.io/badge/scripts-Bash-4eaa25?logo=gnubash&logoColor=white)](https://www.gnu.org/software/bash/)

Lifecycle management scripts for the **Agreement Management Repository** dev stack.

All host scripts call only `podman` and `systemctl --user`; the real work happens in containers. Paths are resolved relative to the script's own location, so they can be invoked from any working directory. Every script supports `-h` / `--help`, and all are idempotent.

> **Source rebuilds** use `./dev.sh` at the repo root (a thin wrapper: stop, install, start). The scripts in this directory handle infrastructure lifecycle.

---

## Table of Contents

- [Quick Reference](#quick-reference)
- [Prerequisites](#prerequisites)
- [common.sh](#commonsh)
- [install.sh](#installsh)
  - [Install usage](#install-usage)
  - [Install steps](#install-steps)
- [build.sh](#buildsh)
- [start.sh](#startsh)
- [stop.sh](#stopsh)
  - [Stop order](#stop-order)
- [restart.sh](#restartsh)
- [uninstall.sh](#uninstallsh)
  - [Uninstall usage](#uninstall-usage)
  - [What is removed](#what-is-removed)
  - [Uninstall examples](#uninstall-examples)
- [status.sh](#statussh)
- [logs.sh](#logssh)
- [dev.sh (project root)](#devsh-project-root)
- [In-Container Scripts](#in-container-scripts)
- [Common Workflows](#common-workflows)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Quick Reference

| Script | One-liner |
|---|---|
| [`common.sh`](#commonsh) | Shared names and helpers, sourced by the other scripts |
| [`install.sh`](#installsh) | Check prerequisites, create `.env`, build image, install all Quadlet units, `daemon-reload` (does not start) |
| [`build.sh`](#buildsh) | Build or rebuild the dev image |
| [`start.sh`](#startsh) | Start all services in order and print the URLs |
| [`stop.sh`](#stopsh) | Stop all services in reverse order |
| [`restart.sh`](#restartsh) | Stop, then start |
| [`uninstall.sh`](#uninstallsh) | Remove everything created; keeps volumes and units unless `--purge` / `--remove-quadlets` |
| [`status.sh`](#statussh) | Live dashboard: services, containers, volumes, images, endpoints |
| [`logs.sh`](#logssh) | View journalctl + podman logs per service or all |
| [`../dev.sh`](#devsh-project-root) | Stop, install, start (after source changes) |

[↑ Back to TOC](#table-of-contents)

---

## Prerequisites

- **Podman** (rootless) configured for the current user
- **systemd --user** session active; linger enabled: `loginctl enable-linger $USER`
- No Docker, no `sudo`: all operations are rootless by design

`.env` is created by `install.sh` from `.env.example` when missing.

[↑ Back to TOC](#table-of-contents)

---

## `common.sh`

Sourced by every host script; not run directly. It defines the shared names (project name `application-ola-sla`, pod, image `localhost/application-ola-sla-dev:latest`, base images, ports `10200` / `10201` / `10205`, service start order, containers, volumes), the label put on everything the repo creates, and helper functions (prerequisite checks, URL printing, unit installation, image build). It also `cd`s to the repo root.

[↑ Back to TOC](#table-of-contents)

---

## `install.sh`

Prepares the stack. It does **not** start any service. Safe to re-run.

### Install usage

```bash
scripts/install.sh [-h|--help]
```

### Install steps

| Step | Action |
|---|---|
| **Prerequisites** | Rootless podman and a systemd user session are required |
| **`.env`** | If missing, created from `.env.example` (mode 600), each `change_me_*` placeholder replaced by a random secret. The initial admin password is `ADMIN_PASSWORD` in `.env` |
| **Stale file** | Removes a legacy `~/.config/containers/systemd/application-ola-sla.env` if present |
| **Stop + build** | Stops a running stack, builds `localhost/application-ola-sla-dev:latest` from `Containerfile`, resets the disposable workspace volume (the database volume is never touched) |
| **Install units** | Copies **all** units from `quadlet/` to `~/.config/containers/systemd/`, substituting `__PROJECT_ROOT__` with the repo's absolute path |
| **Daemon reload** | `systemctl --user daemon-reload` |

The units copied are the files in `quadlet/`: `application-ola-sla-pod.pod`; the containers `-db`, `-phpmyadmin`, `-dev`, `-api-dev` and `-web-dev`; and the volumes `-dev` (workspace), `-db` (database) and `-attachments` (uploaded files), each with the `application-ola-sla` prefix and the `.container` / `.volume` suffix.

Next step: `scripts/start.sh`.

[↑ Back to TOC](#table-of-contents)

---

## `build.sh`

Builds or rebuilds `localhost/application-ola-sla-dev:latest` from `Containerfile` (pinned `ubi10/ubi-minimal:10.3`, Bun 1.3.14, non-root user `app` uid 1000; `bun.lock` is committed). Running containers keep the old image until restarted with `scripts/restart.sh`.

```bash
scripts/build.sh [-h|--help]
```

[↑ Back to TOC](#table-of-contents)

---

## `start.sh`

Starts the services in dependency order and prints the URLs. Does not build.

```bash
scripts/start.sh [-h|--help]
```

Order: pod, MariaDB, phpMyAdmin, toolbox, API, web. It fails with a hint if the units are not installed (run `scripts/install.sh`). All units have healthchecks.

| Service | URL |
|---|---|
| Web UI | http://127.0.0.1:10200 |
| API (docs at `/docs`) | http://127.0.0.1:10201 |
| phpMyAdmin | http://127.0.0.1:10205 |

MariaDB is never published.

[↑ Back to TOC](#table-of-contents)

---

## `stop.sh`

Stops all services in reverse dependency order (applications first, infrastructure last). Services that are already stopped or missing are skipped; data volumes are kept.

```bash
scripts/stop.sh [-h|--help]
```

### Stop order

```mermaid
flowchart LR
    A[web-dev] --> B[api-dev] --> C["dev (toolbox)"] --> D[phpmyadmin] --> E[db] --> F[pod]
```

[↑ Back to TOC](#table-of-contents)

---

## `restart.sh`

Runs `scripts/stop.sh`, then `scripts/start.sh`.

```bash
scripts/restart.sh [-h|--help]
```

[↑ Back to TOC](#table-of-contents)

---

## `uninstall.sh`

Removes what the repo created. Volumes and Quadlet units are **kept by default**, and the script says what it kept.

### Uninstall usage

```bash
scripts/uninstall.sh [--purge] [--remove-quadlets] [--force|-f] [-h|--help]
```

| Flag | Description |
|---|---|
| `--purge` | Also remove the named volumes. **Destroys all database data and uploaded attachments.** Prompts for confirmation unless `-f` / `--force` |
| `--remove-quadlets` | Also remove the repo's units from `~/.config/containers/systemd/` and run `daemon-reload` |
| `--force`, `-f` | Skip the `--purge` confirmation prompt |
| `--volumes`, `-v` | Deprecated alias for `--purge` |
| `--help`, `-h` | Print usage and exit |

The old `--stop`, `--containers`, `--images` and `--all` flags no longer exist. `--purge --remove-quadlets` leaves nothing from the repo on the host (except the checkout).

### What is removed

By default:

- Stopped services, plus failed units (`systemctl --user reset-failed`)
- Containers and the pod (including its infra container)
- Built images (`localhost/application-ola-sla-dev:latest`), labelled dangling layers and build cache
- Pulled base images (`ubi10/ubi-minimal:10.3`, `mariadb:11.4`, `phpmyadmin:5.2.3-apache`), unless another container still uses them (reported as skipped)
- Networks and Podman secrets created by the repo
- Stale files under `$HOME`

Kept unless a flag is given:

| Item | Removed by |
|---|---|
| Volumes `systemd-application-ola-sla-dev` (workspace), `systemd-application-ola-sla-db` (database) and `systemd-application-ola-sla-attachments` (uploaded attachments) | `--purge` |
| Quadlet units in `~/.config/containers/systemd/` | `--remove-quadlets` |

At the end it checks for leftovers (containers, pods, images, networks, secrets, volumes and units filtered to the repo's names) and **exits non-zero** if anything remains.

### Uninstall examples

```bash
# Remove runtime pieces, keep volumes and units
scripts/uninstall.sh

# Also wipe the database (prompts)
scripts/uninstall.sh --purge

# Leave the host as if the repo had never been installed, no prompts
scripts/uninstall.sh --purge --remove-quadlets --force
```

[↑ Back to TOC](#table-of-contents)

---

## `status.sh`

Prints a coloured status dashboard covering all project resources.

```bash
scripts/status.sh
```

It shows each systemd unit (green `active`, yellow `activating` / `deactivating` / `inactive`, red `failed`), the `application-ola-sla-*` containers, named volumes with disk usage, the `localhost/application-ola-sla-dev` image, and, while the pod service is active, the endpoints:

```
Web UI      http://127.0.0.1:10200
API         http://127.0.0.1:10201
Swagger     http://127.0.0.1:10201/docs
OpenAPI     http://127.0.0.1:10201/openapi.json
phpMyAdmin  http://127.0.0.1:10205
```

[↑ Back to TOC](#table-of-contents)

---

## `logs.sh`

Displays logs from `journalctl` (systemd journal) and `podman logs` (container output) for one service or all.

```bash
scripts/logs.sh [service] [--follow|-f] [--lines|-n N]
```

| Short name | systemd unit | Container name |
|---|---|---|
| `pod` | `application-ola-sla-pod-pod.service` | *(pod unit, journal only)* |
| `db` | `application-ola-sla-db.service` | `application-ola-sla-db` |
| `pma` | `application-ola-sla-phpmyadmin.service` | `application-ola-sla-phpmyadmin` |
| `dev` | `application-ola-sla-dev.service` | `application-ola-sla-dev` |
| `api` | `application-ola-sla-api-dev.service` | `application-ola-sla-api-dev` |
| `web` | `application-ola-sla-web-dev.service` | `application-ola-sla-web-dev` |

| Flag | Short | Default | Description |
|---|---|---|---|
| `--follow` | `-f` | off | Tail/follow output live |
| `--lines N` | `-n N` | `50` | Number of historical lines |
| `--help` | `-h` | | Print usage and exit |

With no service, journalctl interleaves all units, then each container's `podman logs` follow (not followed live; name a service for that).

```bash
scripts/logs.sh                 # last 50 lines from every service
scripts/logs.sh api -f          # follow the API
scripts/logs.sh db -n 200       # last 200 lines from the database
scripts/logs.sh dev -n 100      # toolbox (bun install / sync issues)
```

[↑ Back to TOC](#table-of-contents)

---

## `dev.sh` (project root)

Lives at the **repo root** as `./dev.sh`. A thin wrapper equivalent to:

```bash
scripts/stop.sh && scripts/install.sh && scripts/start.sh
```

Run it after any source code change: the image is rebuilt, the units reinstalled, and the toolbox re-syncs the workspace from the image on start. `scripts/start.sh` alone does not rebuild.

[↑ Back to TOC](#table-of-contents)

---

## In-Container Scripts

These scripts live in this directory but are **baked into the container image** and run **inside containers**, not on the host. Do not invoke them directly.

| Script | Runs in container | Purpose |
|---|---|---|
| `start-dev.sh` | `application-ola-sla-dev` | Entrypoint: syncs the workspace, runs `bun install`, writes `/workspace/.ready`, then idles |
| `sync-workspace.sh` | `application-ola-sla-dev` | Syncs source from the image snapshot into the workspace volume |
| `start-api.sh` | `application-ola-sla-api-dev` | Starts the Elysia API server with `bun --watch` |
| `start-web.sh` | `application-ola-sla-web-dev` | Starts the Vite web dev server |

[↑ Back to TOC](#table-of-contents)

---

## Common Workflows

```bash
# First-time install and start
scripts/install.sh
scripts/start.sh

# Daily cycle
scripts/start.sh
scripts/stop.sh

# After editing source code
./dev.sh

# Restart without rebuilding
scripts/restart.sh

# Reinstall keeping the database
scripts/uninstall.sh
scripts/install.sh

# Full reset: wipe everything including the database
scripts/uninstall.sh --purge --remove-quadlets --force
scripts/install.sh
```

[↑ Back to TOC](#table-of-contents)

---

## Troubleshooting

**`Quadlet units not installed`** (from `start.sh`): run `scripts/install.sh`.

**Toolbox container not ready**: inspect the journal and logs.

```bash
journalctl --user -u application-ola-sla-dev.service -n 50
podman logs application-ola-sla-dev
```

**Database password changes not taking effect**: MariaDB initialises users only on the first start with an empty volume. To apply new credentials, wipe the volume and reinstall:

```bash
scripts/uninstall.sh --purge          # destroys all data, prompts
# edit .env (or delete it so install.sh regenerates secrets)
scripts/install.sh
scripts/start.sh
```

**Raw unit status**:

```bash
systemctl --user status application-ola-sla-pod-pod.service
systemctl --user status application-ola-sla-db.service
systemctl --user status application-ola-sla-api-dev.service
systemctl --user status application-ola-sla-web-dev.service
```

[↑ Back to TOC](#table-of-contents)

---

## License

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](../LICENSE)

Copyright (C) 2026 UncleJS. This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

[↑ Back to TOC](#table-of-contents)

---

© 2026 UncleJS — Licensed under [AGPL-3.0-or-later](https://www.gnu.org/licenses/agpl-3.0.txt)
