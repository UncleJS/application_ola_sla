# Agreement Management Repository

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![Elysia](https://img.shields.io/badge/API-Elysia%201.2-8b5cf6?logo=elysia)](https://elysiajs.com)
[![React](https://img.shields.io/badge/UI-React%2019-61dafb?logo=react&logoColor=black)](https://react.dev)
[![MariaDB](https://img.shields.io/badge/DB-MariaDB%2011.4-003545?logo=mariadb&logoColor=white)](https://mariadb.org)
[![TypeScript](https://img.shields.io/badge/lang-TypeScript%205.7-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![OpenAPI](https://img.shields.io/badge/spec-OpenAPI%203.1-85ea2d?logo=openapiinitiative&logoColor=black)](apps/api/openapi.yaml)
[![Podman](https://img.shields.io/badge/containers-Podman%20rootless-892ca0?logo=podman&logoColor=white)](https://podman.io)

Platform for governing SLA and OLA documents — versioning, approvals, RACI assignments, KPI measures, signed-document attachments, Markdown/HTML export, and full audit history.

---

## Table of Contents

- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Monorepo Layout](#monorepo-layout)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Service Endpoints](#service-endpoints)
- [Environment Configuration](#environment-configuration)
  - [App Identity](#app-identity)
  - [Ports](#ports)
  - [Database](#database)
  - [Authentication](#authentication)
  - [Admin Seed User](#admin-seed-user)
  - [phpMyAdmin](#phpmyadmin)
  - [Web App](#web-app)
- [Day-to-Day Development](#day-to-day-development)
- [Security Model](#security-model)
- [API Domains](#api-domains)
  - [Data Conventions](#data-conventions)
- [Web UI](#web-ui)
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

## Architecture

All containers run in one rootless Podman pod managed by systemd Quadlet. Only the web, API and phpMyAdmin ports are published; MariaDB is reachable only inside the pod on `127.0.0.1:3306`.

```mermaid
flowchart LR
    user([Browser]) -->|10200| web
    user -->|10201| api
    user -->|10205| pma
    subgraph pod["Pod: application-ola-sla-pod"]
        web["web-dev (Vite)"]
        api["api-dev (Elysia)"]
        pma["phpMyAdmin"]
        dev["dev toolbox (Bun)"]
        db[("MariaDB 11.4<br/>not published")]
    end
    web -.->|HTTP| api
    api -->|127.0.0.1:3306| db
    pma -->|127.0.0.1:3306| db
    wsvol[("volume: application-ola-sla-dev<br/>/workspace")]
    dbvol[("volume: application-ola-sla-db<br/>/var/lib/mysql")]
    attvol[("volume: application-ola-sla-attachments<br/>/data/attachments")]
    dev --- wsvol
    api --- wsvol
    web --- wsvol
    db --- dbvol
    api --- attvol
```

Quadlet units in `quadlet/` (copied to `~/.config/containers/systemd/` by `scripts/install.sh`; Quadlet prefixes the volume names with `systemd-`):

| Unit | Kind | Purpose |
|---|---|---|
| `application-ola-sla-pod.pod` | pod | Shared network; publishes the web, API and phpMyAdmin ports |
| `application-ola-sla-db.container` | container | MariaDB 11.4 (not published) |
| `application-ola-sla-phpmyadmin.container` | container | phpMyAdmin |
| `application-ola-sla-dev.container` | container | Dev toolbox (Bun), syncs the workspace |
| `application-ola-sla-api-dev.container` | container | Elysia API |
| `application-ola-sla-web-dev.container` | container | Vite web dev server |
| `application-ola-sla-dev.volume` | volume | Disposable `/workspace` |
| `application-ola-sla-db.volume` | volume | Database data (`/var/lib/mysql`) |
| `application-ola-sla-attachments.volume` | volume | Uploaded attachments (`/data/attachments`) |

[↑ Back to TOC](#table-of-contents)

---

## Monorepo Layout

```text
application_ola_sla/
  apps/
    api/                  Elysia API server
      openapi.yaml        Spec-first OpenAPI 3.1 definition
      src/                API source code
    web/                  React + Vite frontend
      src/                Web source code
  packages/
    db/                   Drizzle ORM schema (shared across apps)
    shared/               Shared TypeScript types and utilities
  quadlet/                Podman Quadlet unit files (1 pod, 5 containers, 3 volumes)
  scripts/                Lifecycle scripts: install, build, start, stop, restart, status, logs, uninstall
  Containerfile           Dev toolbox image (ubi10/ubi-minimal:10.3, Bun 1.3.14, non-root user app, uid 1000)
  bun.lock                Committed lockfile
  dev.sh                  Thin wrapper: stop, install, start (use after source changes)
  LICENSE                 GNU AGPL v3 text
  .env.example            Environment variable template (copied to .env by install.sh)
  .env                    Local environment config (gitignored)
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
# 1. Install: checks prerequisites, creates .env (random secrets) if missing,
#    builds the image, installs the Quadlet units, runs daemon-reload
scripts/install.sh

# 2. Start the services and print the URLs
scripts/start.sh
```

`install.sh` is idempotent and does not start anything. If you prefer to set secrets yourself, run `cp .env.example .env` and edit it before step 1. The initial admin password is `ADMIN_PASSWORD` in `.env`.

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

MariaDB is never published; it is reachable only inside the pod.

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
| `JWT_SECRET` | — **(required)** | Secret key for signing JWT tokens, at least 32 bytes. The API **refuses to start** if unset or too short — there is no fallback. |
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

### Web App

| Variable | Default | Description |
|---|---|---|
| `VITE_API_URL` | `http://127.0.0.1:10201` | Optional. Base URL the web app uses to reach the API. |

[↑ Back to TOC](#table-of-contents)

---

## Day-to-Day Development

```bash
# After any source code change: stop, rebuild image + reinstall units, start
./dev.sh

# Start / stop / restart services (without rebuilding)
scripts/start.sh
scripts/stop.sh
scripts/restart.sh

# Rebuild the image only
scripts/build.sh

# Check service health, container states, volumes, and endpoints
scripts/status.sh

# Follow live logs for the API / web dev server
scripts/logs.sh api -f
scripts/logs.sh web -f

# View the last 100 lines from all services
scripts/logs.sh -n 100
```

> See [`scripts/README.md`](scripts/README.md) for full documentation of all ops scripts.

[↑ Back to TOC](#table-of-contents)

---

## Security Model

- **Approvals** are possible only while a version is `UNDER_REVIEW`. Content edits void existing decisions and re-request approval. The submitter cannot approve their own version, and approver lists are de-duplicated.
- **Per-request user check:** every request re-validates the user against the database. An archived user gets `401`, and the admin flag comes from the database, not the token.
- **Mutations** are allowed for admins or members of the owning team.
- **Login rate limit:** repeated login attempts return `429`. Wrong current passwords on `POST /auth/change-password` count against the same budget.
- **Secrets and passwords:** `JWT_SECRET` must be at least 32 bytes. Passwords need at least 12 characters, including a letter and a digit.
- **Archive, not delete:** measures (like master data) are archived, never deleted.

[↑ Back to TOC](#table-of-contents)

---

## API Domains

The API is defined spec-first in `apps/api/openapi.yaml` and always served at `/docs` (Swagger UI) and `/openapi.json`.

| Tag | Covers |
|---|---|
| **Auth** | User login and JWT token issuance (tokens expire per `JWT_EXPIRES_IN`); self-service password change (`POST /auth/change-password`), which signs out the user's other sessions |
| **Bootstrap** | Health check, lookup + master data payload |
| **Master Data** | Clients, business units, teams, suppliers, services, users, measure lookups — create / update / **archive** / **restore** (mutations are admin-only) |
| **Agreements** | SLA/OLA document CRUD, versioning, approval workflows, **archive** / **restore** (admins, the owning team, or the creator when there is no owning team; a reason is required). Each version names its **parties** (client, supplier or team, each with a role such as Customer or Service provider), replaced as a whole via `PUT /agreement-versions/{id}/parties` and copied to new versions |
| **Measures** | KPI definitions and metric tracking (measure names are unique per version). `higherIsBetter` says which way is better when judging results: `true`, `false`, or `null` to infer it (a threshold below the target means higher is better, above it lower is better, no threshold means higher is better) |
| **Measure Results** | KPI actuals per measure and period: `GET`/`POST /measures/{id}/results`, `POST /measures/{id}/results/{resultId}/archive` and `/restore`. CSV import per measure (`POST /measures/{id}/results/import`, columns `period_start,period_end,actual_value,notes`) and per version (`POST /agreement-versions/{id}/results/import`, plus a `measure_name` column), with `dryRun` for a preview; all rows are checked and nothing is written unless every row is valid. Only on measures of approved versions (APPROVED, ACTIVE, SUPERSEDED, or RETIRED with an approval date: a draft retired without approval does not qualify); writes need admin or the owning team and are audited |
| **Attachments** | Signed PDFs and supporting documents per version: `GET`/`POST /agreement-versions/{id}/attachments` (list, with `includeArchived`; upload as `multipart/form-data` with one `file` part), `GET /attachments/{id}/download`, `POST /attachments/{id}/archive` (optional `reason`) and `/restore`. At most 20 MiB per file; only PDF, DOCX, XLSX, PNG and JPEG, judged by the file's bytes (not its name or declared type), and the name's extension must match; macro-enabled Office files are refused. The same content twice among a version's active attachments is `409`. Anyone signed in can list and download active attachments; uploads, archive and restore (and downloading archived files) need admin or the owning team, are refused on archived agreements (`409`) and are audited |
| **Export** | `GET /agreement-versions/{id}/export?format=md\|html` downloads one version as a standalone document for readers without an account: details, services, parties, RACI, measures, the document body and the approval record, with `yyyy-MM-dd HH:mm:ss UTC` timestamps and the license footer. Unapproved versions (including one retired without approval) and archived agreements carry a note. Any signed-in user may export. All stored text is escaped; in HTML a MARKDOWN body is rendered (raw HTML shown as text), an HTML body is reduced to an allowlist of formatting tags with only http(s)/mailto links, and a CSP blocks scripts and remote loads. PDF is not offered (it would need a headless renderer in the image) |
| **Review schedules** | One review schedule per agreement: a frequency in months, the next review date and an optional owner team. `GET`/`PUT`/`DELETE /agreements/{id}/review-schedule`, and `POST /agreements/{id}/review-schedule/complete` to record a review (same permission as editing the agreement; every change is audited) |
| **Version compare** | `GET /agreements/{id}/compare?from=&to=` (version ids): changed fields; added, removed and changed services, parties, RACI and measures; and a line diff of the document body |
| **Dashboard** | Aggregated summary views; due reviews are bucketed as overdue, due within 30 days and due within 90 days. `GET /dashboard/compliance?months=` (1-36, default 12): SLA compliance overall, per month, per agreement (with a monthly trend) and per owning team, plus the 50 most recent breaches; results on a version retired without approval are not counted |
| **Audit** | Immutable change history across all entities (paginated via `limit`/`offset`) |

### Data Conventions

- **Archive-only lifecycle** — nothing is hard-deleted. "Delete" sets `archived_at_UTC`; `POST /master/<entity>/{id}/restore` sets it back to `NULL`. Restore returns `409` when an active record already holds the same unique code/name. `GET /master/archived` lists archived records per entity.
- **Archived agreements** — `POST /agreements/{id}/archive` (with a `reason`) hides an agreement from the agreement list, the dashboard and pending approvals, and makes it and its versions read-only (`409` on any change). Version statuses are kept. `POST /agreements/{id}/restore` brings it back, or returns `409` if an active agreement now uses the same code. `GET /agreements?includeArchived=true` lists archived agreements too; the web list has a **Show archived** toggle.
- **UTC datetime columns** — every datetime column name ends in `_UTC` (`created_at_UTC`, `updated_at_UTC`, `archived_at_UTC`, `approval_date_UTC`, …). The database session runs in UTC. Date-only values are `yyyy-MM-dd`; datetimes are transported as ISO 8601 UTC (`...Z`); the UI renders them in the viewer's local time as `yyyy-MM-dd HH:mm:ss`.
- **Uniqueness among active records** — unique constraints apply only to non-archived rows (via `*_active` generated columns), so an archived record never blocks creating a replacement.
- **Measure results** — periods are inclusive UTC calendar dates (`period_start_UTC`, `period_end_UTC`); the start may not be in the future, and active results of one measure may not overlap (`409`), and neither may those of measures with the same name on the agreement's other versions, so a period is never counted twice. Each result stores its status, computed from the measure's target, threshold and direction when it is recorded: **MET** (target reached), **AT_RISK** (target missed, threshold reached), **BREACHED** (neither) or **NO_TARGET** (the measure has no target). Measures of approved versions cannot change, so the stored status stays right. Results are not edited: archive a wrong one and record it again. Compliance % = (MET + AT_RISK) / (MET + AT_RISK + BREACHED), by the month the period ends in.
- **Attachments** — files live on the named volume `application-ola-sla-attachments` (mounted at `/data/attachments`, set by `ATTACHMENTS_DIR`) under their SHA-256 digest (`ab/abcd…`), never under a client-supplied name; the `agreement_attachment` row keeps the cleaned display name, `mime_type`, `size_bytes`, `sha256`, the uploader and `archived_at_UTC`. Display names are cleaned (last path segment, NFC, no control, bidi or reserved characters, at most 255 characters) and downloads always use `Content-Disposition: attachment` with an ASCII fallback and an RFC 5987 UTF-8 name, plus `nosniff` and a sandboxing CSP. Archiving hides a file but keeps its bytes.
- **Export** — exports are rendered on request and never stored. Times are shown in UTC and labelled `UTC` (the file has no viewer time zone); date-only fields as `yyyy-MM-dd`. Downloads use `Content-Disposition: attachment` (`<agreementCode>-v<n>.md` / `.html`), `nosniff`, a sandboxing CSP and `no-store`.
- **Schema migration** — `packages/db/src/migration.ts` is an idempotent statement list run once at API startup (or via `bun run db:init`). Legacy-evolution steps are guarded by column-existence probes, so re-runs are true no-ops.

[↑ Back to TOC](#table-of-contents)

---

## Web UI

- Dark theme by default, with a light toggle in the header; the choice is saved in `localStorage`.
- Your name in the header opens **Change password** (current password plus the new one twice). Your other sessions are signed out; this one stays signed in, and other tabs in the same browser pick up the new session.
- The version editor has a **Parties** panel next to the RACI; the agreement page lists each version's parties.
- **Review schedules** — the agreement page has a **Review schedule** card to set the frequency, the next review date (`yyyy-MM-dd`, a UTC calendar date) and the owner team, and to **Mark review complete**. Completing a review (possible once it is due within 90 days) sets today (UTC) as the last review date and moves the next review on by the frequency; when that date would not be after today, it moves on from today instead. Month ends are kept: a schedule on the 31st goes 01-31 → 02-28 → 03-31. While a schedule is active, its date is the agreement's review due date on the dashboard and in the agreement list; without one, the review due date of the ACTIVE and APPROVED versions is used. Removing a schedule keeps it as history.
- **Version compare** — **Compare versions** on the agreement page (and, on the version editor, **What changed since the previous version?** next to the approvals) opens a page that shows what changed between two versions: the version details, services, parties, RACI, measures (matched by name, with their changed fields and RACI) and the document body as a line diff with unchanged stretches folded. Pick any two versions, or swap them.
- **KPI actuals and SLA compliance** — on an approved, active or superseded version, or a retired one that was approved, each measure has a **Results** button. It opens a panel with the measure's target, threshold and direction, a trend sparkline against the target, the results table (archive and restore), a form to record a period's actual value, and a CSV import that previews every row (with its status or its problems) before anything is written. **Import results (CSV)** in the measures header imports for several measures at once, matched by `measure_name`. The measure form has **Better when** (Automatic, Higher is better, Lower is better). The dashboard has an **SLA Compliance** panel: overall compliance, a trend per agreement, a per-team breakdown and the latest breaches, for the last 3 to 36 months.
- **Attachments** — the version editor has an **Attachments** section on every version: upload a signed PDF or supporting document (PDF, DOCX, XLSX, PNG, JPEG, up to 20 MiB), download it, and archive it with an optional reason; **Show archived** lists archived files with their date and reason, and **Restore** brings one back.
- **Export** — **Export Markdown** and **Export HTML** in the version editor header download the version as a file to share with clients or suppliers; the HTML page is self-contained and prints cleanly.
- Dates are shown in the viewer's local time as `yyyy-MM-dd HH:mm:ss` (date-only values as `yyyy-MM-dd`).
- A license footer is shown on every page.
- API documentation is served from `apps/api/openapi.yaml` at `/docs`.

[↑ Back to TOC](#table-of-contents)

---

## Workspace Commands

These commands run **inside the dev toolbox container** (`application-ola-sla-dev`). Use `podman exec` to run them:

```bash
# TypeScript type-check all apps
podman exec -it application-ola-sla-dev bun run typecheck

# Lint all apps
podman exec -it application-ola-sla-dev bun run lint

# Run the API and web tests
podman exec -it application-ola-sla-dev bun run test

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
| `scripts/install.sh` | Check prerequisites, create `.env` if missing, build image, install all Quadlet units, `daemon-reload`. Does not start services. Idempotent. |
| `scripts/build.sh` | Build or rebuild the dev image |
| `scripts/start.sh` | Start all services in order and print the URLs |
| `scripts/stop.sh` | Stop all services in reverse order |
| `scripts/restart.sh` | `stop.sh`, then `start.sh` |
| `scripts/uninstall.sh` | Remove everything created, keeping volumes and units unless `--purge` / `--remove-quadlets` |
| `scripts/status.sh` | Live status dashboard (services, containers, volumes, images) |
| `scripts/logs.sh` | View journalctl + podman logs per service or all |
| `scripts/common.sh` | Shared names and helpers, sourced by the other scripts |
| `./dev.sh` | Thin wrapper: stop, install, start |

Every script supports `-h` / `--help`. `uninstall.sh` flags: `--purge` (also remove volumes, including the database and uploaded attachments; prompts unless `-f`/`--force`) and `--remove-quadlets` (also remove the units from `~/.config/containers/systemd/`). `--purge --remove-quadlets` leaves nothing behind.

→ **Full documentation:** [`scripts/README.md`](scripts/README.md)

[↑ Back to TOC](#table-of-contents)

---

## License

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

Copyright (C) 2026 UncleJS. This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

See [LICENSE](LICENSE) for the full text.

[↑ Back to TOC](#table-of-contents)

---

© 2026 UncleJS — Licensed under [AGPL-3.0-or-later](https://www.gnu.org/licenses/agpl-3.0.txt)
