# application_ola_sla

## Model

- Only approved model: `github-copilot/claude-sonnet-4.6`

## Stack

- Web: React + Vite + Bun
- API: Bun + Elysia
- DB: MariaDB + Drizzle
- Docs: OpenAPI spec-first at `apps/api/openapi.yaml`

## Dev-only workflow (non-negotiable)

After any source change, rebuild and restart only the dev stack with:

```bash
./dev.sh
```

Never touch prod unless the user explicitly asks.

## Dev services

- Web UI: `http://127.0.0.1:10200`
- API: `http://127.0.0.1:10201`
- Swagger UI: `http://127.0.0.1:10201/docs`
- OpenAPI JSON: `http://127.0.0.1:10201/openapi.json`
- phpMyAdmin: `http://127.0.0.1:10205`

## Container names

- Toolbox: `application-ola-sla-dev`
- API: `application-ola-sla-api-dev`
- Web: `application-ola-sla-web-dev`
- DB: `application-ola-sla-db`
- phpMyAdmin: `application-ola-sla-phpmyadmin`

## Run commands inside containers

```bash
podman exec -it application-ola-sla-dev bun run test
podman exec -it application-ola-sla-dev bun run typecheck
podman exec -it application-ola-sla-api-dev bun run --cwd /workspace/apps/api dev
podman exec -it application-ola-sla-web-dev bun run --cwd /workspace/apps/web dev --host 0.0.0.0 --port 10200
```

## Hard conventions (enforced — do not regress)

- **Required env:** the API refuses to start without `JWT_SECRET`; first-start admin seeding fails without `ADMIN_PASSWORD`. Never add fallback secrets.
- **Auth:** JWTs carry an `exp` claim (`JWT_EXPIRES_IN`). All `/master/*` mutations are admin-only (403 otherwise); reads need any authenticated user.
- **Archive-only:** never hard-delete. Archive sets `archived_at_UTC`; restore (`POST /master/<entity>/{id}/restore`) sets it `NULL`. Uniqueness applies among active rows only (`*_active` generated columns).
- **Datetime columns:** every datetime column name ends in `_UTC`. API transport is ISO-8601 UTC; UI shows viewer-local time.
- **Migrations:** `packages/db/src/migration.ts` is an idempotent `MigrationStep[]` run once at startup. Guard legacy-evolution steps with `onlyIfColumnExists` / `skipIfRowsExist` — never rely on swallowing SQL errors.
- **Spec-first:** every route change must be mirrored in `apps/api/openapi.yaml`.
- **Validation:** varchar-backed request fields carry `maxLength` matching the column — keep new fields consistent so overflows 422 instead of 500.
- **UI:** all text uses `text-foreground` — never `text-gray-*`, `text-zinc-*`, `text-slate-*`, or `text-muted-foreground`.
- **Quadlets:** `quadlet/` files use the `__PROJECT_ROOT__` placeholder; `scripts/install.sh` (and `dev.sh`, which calls it) template it at copy time. Never hardcode a repo path in a unit file.
