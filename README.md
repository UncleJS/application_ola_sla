# Agreement Management Repository

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](LICENSE.md)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![Elysia](https://img.shields.io/badge/API-Elysia%201.2-8b5cf6?logo=elysia)](https://elysiajs.com)
[![React](https://img.shields.io/badge/UI-React%2019-61dafb?logo=react&logoColor=black)](https://react.dev)
[![MariaDB](https://img.shields.io/badge/DB-MariaDB%2011.4-003545?logo=mariadb&logoColor=white)](https://mariadb.org)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript%205.7-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![OpenAPI](https://img.shields.io/badge/spec-OpenAPI%203.1-85ea2d?logo=openapiinitiative&logoColor=black)](apps/api/openapi.yaml)
[![Podman](https://img.shields.io/badge/containers-Podman%20rootless-892ca0?logo=podman&logoColor=white)](https://podman.io)

Platform for governing SLA and OLA documents — versioning, approvals, RACI assignments, KPI measures, and full audit history.

---

## Table of Contents

- [Tech Stack](#tech-stack)
- [Monorepo Layout](#monorepo-layout)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Service Endpoints](#service-endpoints)
- [Environment Configuration](#environment-configuration)
- [Day-to-Day Development](#day-to-day-development)
- [API Domains](#api-domains)
- [Workspace Commands](#workspace-commands)
- [Scripts Reference](#scripts-reference)
- [License](#license)

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | [Bun](https://bun.sh) |
| API Framework | [Elysia](https://elysiajs.com) 1.2 |
| API Docs | Swagger UI via `@elysiajs/swagger` |
| API Spec | OpenAPI 3.1 — spec-first (`apps/api/openapi.yaml`) |
| Auth | JWT via `@elysiajs/jwt` |
| Web Framework | [React](https://react.dev) 19 + [Vite](https://vitejs.dev) 6 |
| Styling | [Tailwind CSS](https://tailwindcss.com) 4 |
| Routing | React Router 7 |
| Icons | Lucide React |
| Database | MariaDB 11.4 |
| ORM | [Drizzle ORM](https://orm.drizzle.team) 0.39 |
| Containers | Rootless Podman + systemd Quadlet |
| Language | TypeScript 5.7 (strict) |

[↑ Back to TOC](#table-of-contents)

---

## Monorepo Layout

```
application_ola_sla/
├── apps/
│   ├── api/                  — Elysia API server
│   │   ├── openapi.yaml      — Spec-first OpenAPI 3.1 definition
│   │   └── src/              — API source code
│   └── web/                  — React + Vite frontend
│       └── src/              — Web source code
├── packages/
│   ├── db/                   — Drizzle ORM schema (shared across apps)
│   └── shared/               — Shared TypeScript types & utilities
├── .quadlet/                 — Podman Quadlet unit files (pod, containers, volumes)
├── scripts/                  — Ops scripts: install, start, stop, logs, status, uninstall
├── Containerfile.dev         — Dev toolbox image (Bun on UBI 10 minimal)
├── dev.sh                    — Rebuild image + restart all services (use after source changes)
├── .env.example              — Environment variable template (copy to .env)
└── .env                      — Local environment config (gitignored)
```

[↑ Back to TOC](#table-of-contents)

---

## Prerequisites

| Requirement | Notes |
|---|---|
| **Podman** (rootless) | Tested with Podman 5+. Must be configured for rootless operation. |
| **systemd --user** | User systemd session must be running. |
| **Linger enabled** | Run once: `loginctl enable-linger $USER` — keeps user services alive after logout. |
| **Git** | For cloning and version control. |

[↑ Back to TOC](#table-of-contents)

---

## Quick Start

```bash
# 1. Copy the environment template and configure your secrets
cp .env.example .env
nano .env          # update all change_me_* values before proceeding

# 2. Install: register quadlets, build the dev image, and start everything
scripts/install.sh
```

That's it. All services will be running and the URLs printed on completion.

[↑ Back to TOC](#table-of-contents)

---

## Service Endpoints

| Service | URL |
|---|---|
| **Web UI** | http://127.0.0.1:10200 |
| **API** | http://127.0.0.1:10201 |
| **Swagger UI** | http://127.0.0.1:10201/docs |
| **OpenAPI JSON** | http://127.0.0.1:10201/openapi.json |
| **phpMyAdmin** | http://127.0.0.1:10205 |

[↑ Back to TOC](#table-of-contents)

---

## Environment Configuration

All configuration lives in `.env` at the repo root (copy from `.env.example`). The file is **gitignored** and must never be committed.

### App Identity

| Variable | Description |
|---|---|
| `APP_NAME` | Application identifier |
| `NODE_ENV` | `development` or `production` |

### Ports

| Variable | Default | Description |
|---|---|---|
| `WEB_PORT` | `10200` | Vite web dev server. Also used by the API to pin CORS to the web app's origin. |
| `API_PORT` | `10201` | Elysia API server |
| `PMA_PORT` | `10205` | phpMyAdmin |

### Database

| Variable | Description |
|---|---|
| `DB_HOST` | Database host (use `127.0.0.1` inside the pod) |
| `DB_PORT` | Database port (default `3306`) |
| `DB_NAME` | Database name |
| `DB_USER` | Application database user |
| `DB_PASSWORD` | Application user password |
| `DB_ROOT_PASSWORD` | MariaDB root password |
| `MARIADB_DATABASE` | Mirror of `DB_NAME` (used by MariaDB container entrypoint) |
| `MARIADB_USER` | Mirror of `DB_USER` |
| `MARIADB_PASSWORD` | Mirror of `DB_PASSWORD` |
| `MARIADB_ROOT_PASSWORD` | Mirror of `DB_ROOT_PASSWORD` |

> **Note:** `DB_*` variables are used by the API; `MARIADB_*` variables are used by the MariaDB container to create the database on first start. They must match.

### Authentication

| Variable | Default | Description |
|---|---|---|
| `JWT_SECRET` | — **(required)** | Secret key for signing JWT tokens. The API **refuses to start** if unset — there is no fallback. |
| `JWT_EXPIRES_IN` | `8h` | Token lifetime, enforced via the JWT `exp` claim. Accepts `8h`, `30m`, `7d`, or plain seconds. Expired tokens are rejected with `401`. |

> **Authorization model:** every endpoint except `/health`, `/auth/login`, `/openapi.json`, and `/docs` requires a valid bearer token. All `/master/*` **mutations** (create, update, archive, restore) additionally require an **admin** account and return `403` otherwise; reads are available to any authenticated user.

### Admin Seed User

These values are used to create the initial admin account when the database is first initialised.

| Variable | Description |
|---|---|
| `ADMIN_FULL_NAME` | Display name of the initial admin |
| `ADMIN_EMAIL` | Login email of the initial admin |
| `ADMIN_PASSWORD` | Initial admin password. **Required on first start** — seeding fails without it (no fallback). |

### phpMyAdmin

| Variable | Description |
|---|---|
| `PMA_ABSOLUTE_URI` | Full URI to phpMyAdmin (used for redirects) |
| `PMA_HOST` | Database host for phpMyAdmin |
| `PMA_PORT` | Database port for phpMyAdmin |

[↑ Back to TOC](#table-of-contents)

---

## Day-to-Day Development

```bash
# After any source code change — rebuilds the image and restarts all services
./dev.sh

# Start services (without rebuilding) — e.g. after a machine restart
scripts/start.sh

# Stop all services
scripts/stop.sh

# Check service health, container states, volumes, and endpoints
scripts/status.sh

# Follow live logs for the API
scripts/logs.sh api -f

# Follow live logs for the web dev server
scripts/logs.sh web -f

# View the last 100 lines from all services
scripts/logs.sh -n 100
```

> See [`scripts/README.md`](scripts/README.md) for full documentation of all ops scripts.

[↑ Back to TOC](#table-of-contents)

---

## API Domains

The API is defined spec-first in `apps/api/openapi.yaml` and always served at `/docs` (Swagger UI) and `/openapi.json`.

| Tag | Covers |
|---|---|
| **Auth** | User login and JWT token issuance (tokens expire per `JWT_EXPIRES_IN`) |
| **Bootstrap** | Health check, lookup + master data payload |
| **Master Data** | Clients, business units, teams, suppliers, services, users, measure lookups — create / update / **archive** / **restore** (mutations are admin-only) |
| **Agreements** | SLA/OLA document CRUD, versioning, approval workflows |
| **Measures** | KPI definitions and metric tracking (measure names are unique per version) |
| **Dashboard** | Aggregated summary views |
| **Audit** | Immutable change history across all entities (paginated via `limit`/`offset`) |

### Data Conventions

- **Archive-only lifecycle** — nothing is hard-deleted. "Delete" sets `archived_at_UTC`; `POST /master/<entity>/{id}/restore` sets it back to `NULL`. Restore returns `409` when an active record already holds the same unique code/name. `GET /master/archived` lists archived records per entity.
- **UTC datetime columns** — every datetime column name ends in `_UTC` (`created_at_UTC`, `updated_at_UTC`, `archived_at_UTC`, `approval_date_UTC`, …). The API transports timestamps as ISO-8601 UTC (`...Z`); the UI renders them in the viewer's local time.
- **Uniqueness among active records** — unique constraints apply only to non-archived rows (via `*_active` generated columns), so an archived record never blocks creating a replacement.
- **Schema migration** — `packages/db/src/migration.ts` is an idempotent statement list run once at API startup (or via `bun run db:init`). Legacy-evolution steps are guarded by column-existence probes, so re-runs are true no-ops.

[↑ Back to TOC](#table-of-contents)

---

## Workspace Commands

These commands run **inside the dev toolbox container** (`application-ola-sla-dev`). Use `podman exec` to run them:

```bash
# TypeScript type-check all apps
podman exec -it application-ola-sla-dev bun run typecheck

# Lint all apps
podman exec -it application-ola-sla-dev bun run lint

# Production build of the web app
podman exec -it application-ola-sla-dev bun run build:web

# Initialise or migrate the database schema
podman exec -it application-ola-sla-dev bun run db:init
```

[↑ Back to TOC](#table-of-contents)

---

## Scripts Reference

All lifecycle management is handled by scripts in the `scripts/` directory.

| Script | Purpose |
|---|---|
| `scripts/install.sh` | First-time setup: register quadlets, build image, start everything |
| `scripts/uninstall.sh` | Teardown with 5 selectable levels (stop → total wipe) |
| `scripts/start.sh` | Start all services without rebuilding |
| `scripts/stop.sh` | Gracefully stop all services |
| `scripts/status.sh` | Live status dashboard (services, containers, volumes, images) |
| `scripts/logs.sh` | View journalctl + podman logs per service or all |
| `./dev.sh` | Rebuild image + restart (mandatory after source changes) |

→ **Full documentation:** [`scripts/README.md`](scripts/README.md)

[↑ Back to TOC](#table-of-contents)

---

## License

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-lightgrey.svg)](LICENSE.md)

This project is licensed under the [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](LICENSE.md).

> © 2026 Agreement Management Repository contributors. You may share and adapt this work for non-commercial purposes, provided you give appropriate credit and distribute your contributions under the same license.

[↑ Back to TOC](#table-of-contents)
