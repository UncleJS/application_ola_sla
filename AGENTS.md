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
podman exec -it application-ola-sla-dev bun test
podman exec -it application-ola-sla-api-dev bun run --cwd /workspace/apps/api dev
podman exec -it application-ola-sla-web-dev bun run --cwd /workspace/apps/web dev --host 0.0.0.0 --port 10200
```
