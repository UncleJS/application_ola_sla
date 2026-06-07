# Operations Scripts

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](../LICENSE.md)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![Podman](https://img.shields.io/badge/containers-Podman%20rootless-892ca0?logo=podman&logoColor=white)](https://podman.io)
[![Shell](https://img.shields.io/badge/scripts-Bash-4eaa25?logo=gnubash&logoColor=white)](https://www.gnu.org/software/bash/)

Lifecycle management scripts for the **Agreement Management Repository** dev stack.

All scripts run on the **host machine** — not inside containers. They are self-contained: paths are resolved relative to the script's own location, so they can be invoked from any working directory.

> **Source rebuilds** use `./dev.sh` at the repo root (not covered here). Use that after any source code change. The scripts in this directory handle infrastructure lifecycle only.

---

## Table of Contents

- [Quick Reference](#quick-reference)
- [Prerequisites](#prerequisites)
- [install.sh](#installsh)
- [uninstall.sh](#uninstallsh)
- [start.sh](#startsh)
- [stop.sh](#stopsh)
- [status.sh](#statussh)
- [logs.sh](#logssh)
- [dev.sh (project root)](#devsh-project-root)
- [In-Container Bootstrap Scripts](#in-container-bootstrap-scripts)
- [Common Workflows](#common-workflows)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Quick Reference

| Script | One-liner |
|---|---|
| [`install.sh`](#installsh) | First-time setup: register quadlets, build image, start all services |
| [`uninstall.sh`](#uninstallsh) | Teardown with 5 selectable levels |
| [`start.sh`](#startsh) | Start all services (no image rebuild) |
| [`stop.sh`](#stopsh) | Gracefully stop all services |
| [`status.sh`](#statussh) | Live dashboard: services, containers, volumes, images, endpoints |
| [`logs.sh`](#logssh) | View journalctl + podman logs per service or all |
| [`../dev.sh`](#devsh-project-root) | Rebuild image + restart (after source changes) |

[↑ Back to TOC](#table-of-contents)

---

## Prerequisites

- **Podman** (rootless) configured for the current user
- **systemd --user** session active; linger enabled: `loginctl enable-linger $USER`
- **`.env` file** present at repo root — copy from `.env.example` and set all secrets before running `install.sh`
- No Docker, no `sudo` — all operations are rootless by design

[↑ Back to TOC](#table-of-contents)

---

## `install.sh`

First-time setup. Registers the Quadlet unit files, builds the dev image, and starts all services in the correct order.

### Usage

```bash
scripts/install.sh
```

No flags. Run once per environment setup.

### What it does

| Step | Action |
|---|---|
| **Guard 1** | Fails if `.env` is missing at repo root — prints copy instructions |
| **Guard 2** | Fails if a stale host-level env file exists at `~/.config/containers/systemd/application-ola-sla.env` — prints removal command |
| **Guard 3** | Fails if Quadlet files are already present in `~/.config/containers/systemd/` — prints reinstall instructions |
| **Copy quadlets** | Templates all `.quadlet/application-ola-sla-*` files into `~/.config/containers/systemd/`, substituting the `__PROJECT_ROOT__` placeholder with the repo's absolute path (so `EnvironmentFile=` always points at the repo-local `.env`, wherever the repo lives) |
| **Build image** | `podman build` — builds `localhost/application-ola-sla-dev:latest` from `Containerfile.dev` |
| **Daemon reload** | `systemctl --user daemon-reload` — registers the new unit files |
| **Start: pod** | `application-ola-sla-pod-pod.service` |
| **Start: db** | `application-ola-sla-db.service` |
| **Start: phpMyAdmin** | `application-ola-sla-phpmyadmin.service` |
| **Start: toolbox** | `application-ola-sla-dev.service` |
| **Wait** | Polls `podman exec application-ola-sla-dev true` up to 30 seconds |
| **Workspace sync** | Runs `sync-workspace.sh true && bun install` inside the toolbox container |
| **Start: api-dev** | `application-ola-sla-api-dev.service` |
| **Start: web-dev** | `application-ola-sla-web-dev.service` |
| **Output** | Prints all service URLs |

### Exit codes

| Code | Reason |
|---|---|
| `0` | Success |
| `1` | Any guard failure, build failure, or toolbox startup timeout |

### Already installed?

If Quadlet files already exist, `install.sh` exits with a message. To reinstall cleanly:

```bash
scripts/uninstall.sh --containers
scripts/install.sh
```

To rebuild after source changes without reinstalling, use `./dev.sh` instead.

[↑ Back to TOC](#table-of-contents)

---

## `uninstall.sh`

Teardown with five selectable levels. Each level includes all levels above it. Designed for everything from a quick pause to a full scorched-earth reset.

### Usage

```bash
scripts/uninstall.sh [LEVEL] [--force|-f]
```

### Teardown levels

| Flag | Short | Description |
|---|---|---|
| `--stop` | `-s` | Stop all systemd services. Everything else preserved. |
| `--containers` | `-c` | Above + remove all containers and pod + remove Quadlet unit files from systemd dir + `daemon-reload` |
| `--volumes` | `-v` | Above + delete named volumes. **Destroys all database data. Prompts for confirmation.** |
| `--images` | `-i` | Above + remove the local dev image (`localhost/application-ola-sla-dev:latest`) |
| `--all` | `-a` | All of the above. Full scorched-earth teardown. |

### Options

| Flag | Short | Description |
|---|---|---|
| `--force` | `-f` | Skip all confirmation prompts. Safe for CI/scripting. |
| `--help` | `-h` | Print usage and exit |

### Cumulative action matrix

| Action | `--stop` | `--containers` | `--volumes` | `--images` | `--all` |
|---|:---:|:---:|:---:|:---:|:---:|
| Stop systemd services | ✓ | ✓ | ✓ | ✓ | ✓ |
| Remove containers | | ✓ | ✓ | ✓ | ✓ |
| Remove pod | | ✓ | ✓ | ✓ | ✓ |
| Remove Quadlet unit files | | ✓ | ✓ | ✓ | ✓ |
| `systemctl --user daemon-reload` | | ✓ | ✓ | ✓ | ✓ |
| Delete named volumes ⚠ | | | ✓ | ✓ | ✓ |
| Remove local dev image | | | | ✓ | ✓ |

### Resources managed

**Services stopped** (reverse dependency order):

```
application-ola-sla-web-dev.service
application-ola-sla-api-dev.service
application-ola-sla-dev.service
application-ola-sla-phpmyadmin.service
application-ola-sla-db.service
application-ola-sla-pod-pod.service
```

**Containers removed** (`--containers`+):

```
application-ola-sla-web-dev
application-ola-sla-api-dev
application-ola-sla-dev
application-ola-sla-phpmyadmin
application-ola-sla-db
```

**Pod removed** (`--containers`+):

```
application-ola-sla-pod
```

**Quadlet unit files removed** from `~/.config/containers/systemd/` (`--containers`+):

```
application-ola-sla-api-dev.container
application-ola-sla-db.container
application-ola-sla-db.volume
application-ola-sla-dev.container
application-ola-sla-dev.volume
application-ola-sla-phpmyadmin.container
application-ola-sla-pod.pod
application-ola-sla-web-dev.container
```

**Named volumes deleted** (`--volumes`+):

```
systemd-application-ola-sla-dev    — workspace volume
systemd-application-ola-sla-db     — database volume  ⚠ all DB data lives here
```

**Image removed** (`--images`+):

```
localhost/application-ola-sla-dev:latest    — locally built dev image
```

> Pulled images (`docker.io/library/mariadb:11.4`, `docker.io/phpmyadmin:5-apache`) are **not touched** at any level.

### Examples

```bash
# Pause for the night — fastest, everything preserved
scripts/uninstall.sh --stop

# Clean slate to reinstall (keeps DB data and image)
scripts/uninstall.sh --containers

# Wipe the database and reinstall fresh (keeps image cache)
scripts/uninstall.sh --volumes

# Remove everything including the built image (forces full rebuild on next install)
scripts/uninstall.sh --images

# Total reset — no prompts (useful for CI or provisioning scripts)
scripts/uninstall.sh --all --force
```

[↑ Back to TOC](#table-of-contents)

---

## `start.sh`

Starts all services in dependency order. Does **not** rebuild the image. Use `./dev.sh` if you need a rebuild.

### Usage

```bash
scripts/start.sh
```

### What it does

1. **Guards:** checks that Quadlet unit files exist in `~/.config/containers/systemd/` — exits with a clear message if not found (run `scripts/install.sh` first)
2. Starts services in order: **pod → db → phpMyAdmin → toolbox**
3. **Waits** up to 30 seconds for the toolbox container (`application-ola-sla-dev`) to become ready — exits with an error and a diagnostic command if the timeout is reached
4. Starts: **api-dev → web-dev**
5. Prints all service URLs

### When to use

| Situation | Command |
|---|---|
| After `scripts/stop.sh` | `scripts/start.sh` |
| After machine restart (linger enabled) | `scripts/start.sh` |
| After `scripts/uninstall.sh --stop` | `scripts/start.sh` |
| After source changes | `./dev.sh` (not this script) |
| First-time setup | `scripts/install.sh` (not this script) |

[↑ Back to TOC](#table-of-contents)

---

## `stop.sh`

Gracefully stops all services in reverse dependency order (applications first, infrastructure last).

### Usage

```bash
scripts/stop.sh
```

### Stop order

```
web-dev → api-dev → dev (toolbox) → phpmyadmin → db → pod
```

All stops use `|| true` — the script never fails on services that are already stopped or not found. Safe to run at any time.

[↑ Back to TOC](#table-of-contents)

---

## `status.sh`

Prints a coloured status dashboard covering all project resources.

### Usage

```bash
scripts/status.sh
```

### Output sections

**Services** — each systemd unit with colour-coded status:

| Colour | Meaning |
|---|---|
| 🟢 Green | `active` — running normally |
| 🟡 Yellow | `activating`, `deactivating`, or `inactive` |
| 🔴 Red | `failed` |

**Containers** — `podman ps -a` filtered to `application-ola-sla-*`, coloured by state (Up = green, Exited/Dead = red)

**Volumes** — all `application-ola-sla-*` named volumes with disk usage

**Images** — `localhost/application-ola-sla-dev` with tag, size, and age

**Endpoints** — only shown when the pod service is active:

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

Displays logs from both `journalctl` (systemd journal) and `podman logs` (container stdout/stderr) for one service or all services.

### Usage

```bash
scripts/logs.sh [service] [--follow|-f] [--lines|-n N]
```

### Service name map

| Short name | systemd unit | Container name |
|---|---|---|
| `pod` | `application-ola-sla-pod-pod.service` | *(pod unit — journal only)* |
| `db` | `application-ola-sla-db.service` | `application-ola-sla-db` |
| `pma` | `application-ola-sla-phpmyadmin.service` | `application-ola-sla-phpmyadmin` |
| `dev` | `application-ola-sla-dev.service` | `application-ola-sla-dev` |
| `api` | `application-ola-sla-api-dev.service` | `application-ola-sla-api-dev` |
| `web` | `application-ola-sla-web-dev.service` | `application-ola-sla-web-dev` |

### Flags

| Flag | Short | Default | Description |
|---|---|---|---|
| `--follow` | `-f` | off | Tail/follow output live |
| `--lines N` | `-n N` | `50` | Number of historical lines to show |
| `--help` | `-h` | — | Print usage and exit |

### Behaviour

**Single service** (e.g. `scripts/logs.sh api`):
1. Prints `journalctl` output for the systemd unit
2. Prints `podman logs` output for the container (separated by a visual header)
3. With `-f`: both sources follow live

**All services** (no service argument):
1. `journalctl` interleaves all 6 units natively — timestamps are correctly ordered
2. Individual `podman logs` output per container follows (without `-f`)
3. With `-f`: journalctl follows all units; podman logs are shown without follow (use a specific service name for live container following)

### Examples

```bash
# Last 50 lines from every service (journal + podman logs)
scripts/logs.sh

# Follow the API live
scripts/logs.sh api -f

# Last 200 lines from the database
scripts/logs.sh db -n 200

# phpMyAdmin logs, last 50 lines
scripts/logs.sh pma

# Follow the web dev server, show 20 lines of history
scripts/logs.sh web -f -n 20

# Toolbox container logs (useful for bun install / sync issues)
scripts/logs.sh dev -n 100
```

[↑ Back to TOC](#table-of-contents)

---

## `dev.sh` (project root)

Not in this directory — lives at the **repo root** as `./dev.sh`.

This is the mandatory rebuild script. Run it after **any source code change**. It:

1. Re-templates the Quadlet files into `~/.config/containers/systemd/` (substituting `__PROJECT_ROOT__` with the repo's absolute path)
2. Stops all services
3. Removes containers and the workspace volume (the DB volume is preserved)
4. Rebuilds `localhost/application-ola-sla-dev:latest` from `Containerfile.dev`
5. `daemon-reload`, starts everything from scratch
6. Syncs the workspace and runs `bun install` inside the toolbox
7. Starts api-dev and web-dev

> Do **not** use `scripts/start.sh` as a substitute after source changes — it does not rebuild the image.

[↑ Back to TOC](#table-of-contents)

---

## In-Container Bootstrap Scripts

These three scripts live in the same directory but are **baked into the container image** at build time and run **inside containers** — not on the host. They are not for direct invocation.

| Script | Runs in container | Purpose |
|---|---|---|
| `sync-workspace.sh` | `application-ola-sla-dev` | Syncs source from the bootstrap snapshot into the workspace volume |
| `start-api.sh` | `application-ola-sla-api-dev` | Starts the Elysia API server with `bun --watch` |
| `start-web.sh` | `application-ola-sla-web-dev` | Starts the Vite web dev server |

[↑ Back to TOC](#table-of-contents)

---

## Common Workflows

### First-time install

```bash
cp .env.example .env
nano .env                    # set all change_me_* values
scripts/install.sh
```

### Daily cycle

```bash
scripts/start.sh             # morning — start without rebuild
# ... develop ...
scripts/stop.sh              # evening — graceful stop
```

### After editing source code

```bash
./dev.sh                     # rebuilds image + restarts everything
```

### Full reset — keep database

Reinstall the stack without touching DB data or the image cache.

```bash
scripts/uninstall.sh --containers
scripts/install.sh
```

### Nuclear reset — wipe everything

Destroys all containers, volumes (including DB), and the built image. Starts completely fresh.

```bash
scripts/uninstall.sh --all --force
cp .env.example .env
nano .env                    # reconfigure secrets
scripts/install.sh
```

[↑ Back to TOC](#table-of-contents)

---

## Troubleshooting

### `ERROR: Missing repo-local .env`

The `.env` file does not exist at the repo root.

```bash
cp .env.example .env
nano .env    # edit all change_me_* values
```

---

### `ERROR: Stale host env file detected`

A legacy env file exists at `~/.config/containers/systemd/application-ola-sla.env`. This conflicts with the repo-local `.env` approach.

```bash
rm ~/.config/containers/systemd/application-ola-sla.env
```

---

### `Quadlets already installed — run uninstall first`

Quadlet unit files are already present in `~/.config/containers/systemd/`. Either the stack is already installed, or a previous install left orphaned files.

```bash
scripts/uninstall.sh --containers
scripts/install.sh
```

---

### `ERROR: Toolbox container did not become ready within 30s`

The `application-ola-sla-dev` container started but did not become exec-able in time. Check its journal for the root cause:

```bash
journalctl --user -u application-ola-sla-dev.service -n 50
podman logs application-ola-sla-dev
```

Common causes: image build issue, volume mount error, or systemd ordering race. Running `./dev.sh` often resolves transient cases.

---

### `ERROR: Quadlet files not found` (from `start.sh`)

The stack has not been installed yet, or was uninstalled at `--containers` level or above.

```bash
scripts/install.sh
```

---

### Database password changes not taking effect

MariaDB initialises the database (creates users, sets passwords) only on the **first start** with an empty volume. If you change `DB_PASSWORD` / `MARIADB_PASSWORD` in `.env` after the volume already exists, the change has no effect.

To apply new credentials, the volume must be wiped and the DB re-initialised:

```bash
scripts/uninstall.sh --volumes    # ⚠ destroys all data — confirm prompt
nano .env                          # update passwords
scripts/install.sh                 # fresh DB initialisation with new credentials
```

---

### Checking raw systemd unit status

```bash
systemctl --user status application-ola-sla-pod-pod.service
systemctl --user status application-ola-sla-db.service
systemctl --user status application-ola-sla-api-dev.service
systemctl --user status application-ola-sla-web-dev.service
```

[↑ Back to TOC](#table-of-contents)

---

## License

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](../LICENSE.md)

This project is licensed under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](../LICENSE.md).

> © 2026 Agreement Management Repository contributors. You may share and adapt this work for non-commercial purposes, provided you give appropriate credit and distribute your contributions under the same license.

[↑ Back to TOC](#table-of-contents)
