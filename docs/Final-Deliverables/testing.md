# Testing

## Layout and inventory

Jest 30, ts-jest and the Nest testing module run TypeScript specs. Supertest exercises HTTP routes. Existing suites stay next to the code they cover. `tests/integration/` holds the new cross-layer notification ownership spec, which uses the real controller, role guard, service, exception filter and response envelope with a test principal and repository doubles. [Jest and npm configuration](../../package.json)

| Area | Specs |
| --- | --- |
| common | [all-exceptions.filter](../../src/common/filters/all-exceptions.filter.spec.ts) |
| config | [cors.e2e](../../src/config/cors.e2e.spec.ts), [env.validation](../../src/config/env.validation.spec.ts) |
| database | [initial-schema](../../src/database/migrations/initial-schema.spec.ts), [migration-chain.database.e2e](../../src/database/migrations/migration-chain.database.e2e.spec.ts), [schema-integrity](../../src/database/migrations/schema-integrity.spec.ts), [development-accounts](../../src/database/seeds/development-accounts.spec.ts) |
| health | [health.service](../../src/health/health.service.spec.ts) |
| activity-logs | [activity-logs.service](../../src/modules/activity-logs/activity-logs.service.spec.ts) |
| admin | [staff-provisioning.e2e](../../src/modules/admin/staff-provisioning.e2e.spec.ts) |
| auth | [auth-guards](../../src/modules/auth/auth-guards.spec.ts), [auth-rate-limit.redis.e2e](../../src/modules/auth/auth-rate-limit.redis.e2e.spec.ts), [auth.database.e2e](../../src/modules/auth/auth.database.e2e.spec.ts), [auth.e2e](../../src/modules/auth/auth.e2e.spec.ts), [auth.service](../../src/modules/auth/auth.service.spec.ts), [jwt-security](../../src/modules/auth/jwt-security.spec.ts), [whatsapp-otp.sender](../../src/modules/auth/whatsapp-otp.sender.spec.ts) |
| availability | [availability.service](../../src/modules/availability/availability.service.spec.ts) |
| cart | [cart.service](../../src/modules/cart/cart.service.spec.ts) |
| categories | [admin-categories](../../src/modules/categories/admin-categories.spec.ts), [categories.service](../../src/modules/categories/categories.service.spec.ts) |
| employees | [employees.controller](../../src/modules/employees/employees.controller.spec.ts) |
| finance | [finance.service](../../src/modules/finance/finance.service.spec.ts) |
| media | [image-processing](../../src/modules/media/image-processing.spec.ts), [media.service](../../src/modules/media/media.service.spec.ts) |
| notifications | [notifications.service](../../src/modules/notifications/notifications.service.spec.ts) |
| orders | [quotes.service](../../src/modules/orders/quotes.service.spec.ts) |
| packages | [packages.service](../../src/modules/packages/packages.service.spec.ts) |
| products | [admin-products](../../src/modules/products/admin-products.spec.ts), [products.service](../../src/modules/products/products.service.spec.ts), [public-catalog](../../src/modules/products/public-catalog.spec.ts) |
| reviews | [reviews.service](../../src/modules/reviews/reviews.service.spec.ts) |
| statistics | [statistics.service](../../src/modules/statistics/statistics.service.spec.ts) |
| units | [publication-requests](../../src/modules/units/publication-requests.spec.ts), [units-media.service](../../src/modules/units/units-media.service.spec.ts) |
| HTTP integration | [notification-ownership.e2e](../../tests/integration/notification-ownership.e2e.spec.ts) |

## Scope

| Type | Scope |
| --- | --- |
| Unit and service | Environment validation, error formatting, JWT and guard behavior, auth rules, catalog, availability, pricing, quotes, finance, reviews, notifications, statistics and related business rules. Repository and SQL doubles isolate services. Image tests also exercise Sharp and temporary files. |
| HTTP integration and API | CORS, auth and staff provisioning use in-process Nest apps with Supertest and selected doubles. The notification test verifies the HTTP 404 and absence of a write for another client, plus a successful owned update. |
| Database and Redis integration | Migration-chain tests create temporary PostgreSQL databases, run fresh and upgrade paths and test integrity. Redis tests verify concurrent increments, expiry and recovery with a real Redis server. |
| Backend E2E | The database-backed auth suite boots the Nest app against migrated PostgreSQL and real Redis with test-prefixed keys. It exercises identity, authorization, catalog, checkout, fulfillment, insurance and payout workflows. The suite overrides WhatsApp delivery. |
| Browser and live services | Browser E2E and real GREEN-API or FCM delivery suites were not found. |

## Run locally

Use Node.js 22 to match CI. Run `npm ci`. Start disposable PostgreSQL and Redis instances, for example with `docker compose up -d` using [the local service definitions](../../docker-compose.yml). Export the test connection variables in the shell that starts Jest. Plain npm test scripts do not load a local environment file for the migration spec.

- Export `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USER`, `DATABASE_PASSWORD`, `REDIS_HOST` and `REDIS_PORT`. The migration-chain spec hardcodes loopback for PostgreSQL, so expose the disposable database locally. The PostgreSQL user needs permission to create and drop temporary databases from the `postgres` maintenance database. The suite generates the test database names.
- Redis must accept local test connections. Tests create namespaced keys and clean up their dedicated keys. Local setup names are listed in [.env.example](../../.env.example). The database-backed auth suite supplies auth and integration fixture values in setup.

```sh
npm test -- --runInBand
npm run test:e2e
npm test -- --runInBand --testPathIgnorePatterns=e2e
npm test -- --runInBand tests/integration/notification-ownership.e2e.spec.ts
npm test -- --runInBand --coverage
```

The first command discovers every `*.spec.ts`. The second selects files with `e2e` in the matched path and overlaps the first. The third excludes those specs for a unit and service run without databases. Coverage is optional and has no enforced threshold.

## Validation results

Local run on 3 December 2026 using Node.js 24.16.0 and local PostgreSQL and Redis. The CI runner is configured for Node.js 22.

| Run | Result |
| --- | --- |
| `npm test -- --runInBand` | 36 suites passed. 287 tests passed, 0 failed. |
| `npm run test:e2e` | 7 suites passed. 71 tests passed, 0 failed. |
| Swagger/Postman parity test alone | Passed. |
| `npm run lint` and `npm run build` | Both passed. |
| `npm run swagger:validate` | Passed. The frontend YAML has 110 paths. |
| Compiled TypeORM migration CLI | The previous local validation applied all 25 migrations to a fresh disposable PostgreSQL database. The Jest migration-chain suite passed again. |

The contract test verifies that the generated and served Swagger match the frontend YAML and that Swagger and the Auth Postman collection list exactly the registered API operations. The refreshed contract includes media, reviews, notifications, admin activity and statistics. The served and checked-in documents also passed an independent OpenAPI 3.1 structure check, embedded JSON Schema checks and local reference resolution. [Contract test](../../src/modules/auth/auth.database.e2e.spec.ts#L1624) · [Frontend API YAML](../Kanz-Tools-Frontend-Swagger-v1.1.yaml) · [Auth Postman collection](../Kanz-Tools-Auth.postman_collection.json)

The parity test checks that every registered operation appears and validates selected request examples. Full Postman execution and response-by-response schema validation remain open. Some older endpoints still have sparse schemas. The submission Swagger JSON is a historical artifact.

## Coverage gaps

Add database-backed HTTP coverage for duplicate reviews and notification reads across persisted accounts. Extend HTTP coverage for statistics and activity logs. The new ownership spec isolates repository behavior, so it leaves actual notification persistence to separate integration coverage. Browser flows, vendor delivery, performance and a production-like deployment smoke test remain open. [Performance results](performance-optimization.md) · [CI/CD](ci-cd.md)
