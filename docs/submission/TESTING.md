# Testing

This is the earlier audit snapshot. See the [current testing guide](../testing.md) for the complete inventory, setup and latest run results.

## Commands

- `npm test` runs Jest. The config in `package.json` matches every `*.spec.ts`, so database e2e files are included.
- `npm run test:e2e` runs the same e2e specs again with `--runInBand`.
- `npm run lint` runs ESLint on `src/**/*.ts`.
- `npm run build` compiles the Nest project.

This audit did not re-run Jest, ESLint, or the build. Do not treat an earlier session as a result of this audit.

## Layout

At the time of this audit, tests lived next to the code they covered.

- Unit and service specs: `src/modules/**/*.spec.ts`, `src/config/*.spec.ts`, `src/health/health.service.spec.ts`, `src/common/filters/all-exceptions.filter.spec.ts`.
- Auth database e2e: `src/modules/auth/auth.database.e2e.spec.ts` and `src/modules/auth/auth-rate-limit.redis.e2e.spec.ts`.
- Migration chain e2e: `src/database/migrations/migration-chain.database.e2e.spec.ts`.
- CORS e2e: `src/config/cors.e2e.spec.ts`.

## What the tests cover

Auth specs cover password hashing, OTP behavior, JWT expiry, refresh rotation, guards, and rate limiting. Cart, package, quote, availability, catalog, publication, media, finance, and Phase 10 specs cover their service rules with mocked repositories or mocked SQL. Phase 10 specs cover review rules, notification ownership, token removal, a failed push that does not throw, statistics SQL, activity ordering, and payout approval logging.

The auth database e2e uses disposable PostgreSQL and a test-specific client connected to Redis. The migration-chain e2e applies and rolls back migrations on a disposable database. Those files were not executed in this audit.

## Mocks and external services

- Phase 10 push tests mock `fetch`. They do not call Google.
- Media tests use temporary directories and Sharp.
- Most order, finance, and publication specs pass fake TypeORM managers.
- The database-backed auth suite overrides the injected WhatsApp sender.
- Real FCM, GREEN-API, and a live application database were not used.

## Gaps

- No HTTP e2e for reviews, notifications, statistics, or activity logs.
- No test proves migration `195` against a database in this audit.
- Jest has no coverage threshold.
- `npm test` and `npm run test:e2e` overlap because the default regex already includes e2e files.
- Load tests are not present.

## Recommended next tests

Run the migration-chain e2e after migration `195` is included, then one HTTP test that creates a closed order, submits one TOOL review, and rejects a second review. Add an HTTP test that user A cannot mark user B's notification read.
