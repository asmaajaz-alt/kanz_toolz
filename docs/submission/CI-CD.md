# CI/CD

See the [current CI/CD guide](../ci-cd.md) for the workflow and local validation outcome.

## What exists

`.github/workflows/ci.yml` defines one `test` job. It runs on every `push` and every `pull_request`. The job was not executed during this audit.

The job starts PostgreSQL 16 and Redis 7 service containers, checks out the repository, installs Node 22, and runs:

1. `npm ci`
2. `npm run lint`
3. `npm test -- --runInBand`
4. `npm run test:e2e`
5. `npm run build`
6. `npm run migration:run:test`
7. `npm run swagger:validate`

`migration:run:test` applies TypeORM migrations to the CI database after the build. The application itself does not run migrations on startup (`migrationsRun: false`).

`swagger:validate` looks for `Kanz-Tools-Frontend-Swagger-v1.1.yaml` at the repository root. The file is under `docs/`, so the command currently fails before parsing.

## Secrets and environment

The workflow puts test database, Redis, and JWT values in the job `env`. They are fixture values, not production secrets. The workflow file does not set `OTP_HMAC_SECRET`, `OTP_OUTBOX_ENCRYPTION_KEY`, `GREEN_API_URL`, `GREEN_API_ID`, or `GREEN_API_TOKEN`. Those variables are required by `src/config/env.validation.ts` when the application boots. Database e2e specs set their own `process.env` before creating the app. A direct `nest start` in this workflow would fail validation.

## Deployment

There is no deploy job, container registry step, or production environment. `docker-compose.yml` only runs local PostgreSQL and Redis. Deployment is not automated.

## Limits

- E2E runs twice: the default Jest regex already includes `*.e2e.spec.ts`, and the workflow calls `test:e2e` afterward.
- There is no separate `tsc --noEmit` step. `npm run build` is the typecheck.
- The Swagger check targets the older frontend YAML, not the generated submission document.
- No branch protection or required-check configuration is stored in this repository.

## Minimal pipeline to add later

Keep the current job. Add the missing OTP and GREEN-API fixture variables so a boot test can start. Point Swagger validation at `docs/submission/swagger.json`. Add a deploy job only when a real host exists.
