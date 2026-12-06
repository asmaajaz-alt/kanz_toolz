# Testing

## Layout and inventory

Jest 30, ts-jest and the Nest testing module run TypeScript specs. Supertest exercises HTTP routes. Existing suites stay next to the code they cover. `tests/integration/` holds the new cross-layer notification ownership spec, which uses the real controller, role guard, service, exception filter and response envelope with a test principal and repository doubles. [Jest and npm configuration](../package.json)

| Area | Specs |
| --- | --- |
| common | [all-exceptions.filter](../project/src/common/filters/all-exceptions.filter.spec.ts) |
| config | [cors.e2e](../project/src/config/cors.e2e.spec.ts), [env.validation](../project/src/config/env.validation.spec.ts) |
| database | [initial-schema](../project/src/database/migrations/initial-schema.spec.ts), [migration-chain.database.e2e](../project/src/database/migrations/migration-chain.database.e2e.spec.ts), [schema-integrity](../project/src/database/migrations/schema-integrity.spec.ts), [development-accounts](../project/src/database/seeds/development-accounts.spec.ts) |
| health | [health.service](../project/src/health/health.service.spec.ts) |
| activity-logs | [activity-logs.service](../project/src/modules/activity-logs/activity-logs.service.spec.ts) |
| admin | [staff-provisioning.e2e](../project/src/modules/admin/staff-provisioning.e2e.spec.ts) |
| auth | [auth-guards](../project/src/modules/auth/auth-guards.spec.ts), [auth-rate-limit.redis.e2e](../project/src/modules/auth/auth-rate-limit.redis.e2e.spec.ts), [auth.database.e2e](../project/src/modules/auth/auth.database.e2e.spec.ts), [auth.e2e](../project/src/modules/auth/auth.e2e.spec.ts), [auth.service](../project/src/modules/auth/auth.service.spec.ts), [jwt-security](../project/src/modules/auth/jwt-security.spec.ts), [whatsapp-otp.sender](../project/src/modules/auth/whatsapp-otp.sender.spec.ts) |
| availability | [availability.service](../project/src/modules/availability/availability.service.spec.ts) |
| cart | [cart.service](../project/src/modules/cart/cart.service.spec.ts) |
| categories | [admin-categories](../project/src/modules/categories/admin-categories.spec.ts), [categories.service](../project/src/modules/categories/categories.service.spec.ts) |
| employees | [employees.controller](../project/src/modules/employees/employees.controller.spec.ts) |
| finance | [finance.service](../project/src/modules/finance/finance.service.spec.ts) |
| media | [image-processing](../project/src/modules/media/image-processing.spec.ts), [media.service](../project/src/modules/media/media.service.spec.ts) |
| notifications | [notifications.service](../project/src/modules/notifications/notifications.service.spec.ts) |
| orders | [quotes.service](../project/src/modules/orders/quotes/quotes.service.spec.ts) |
| packages | [packages.service](../project/src/modules/packages/packages.service.spec.ts) |
| products | [admin-products](../project/src/modules/products/admin-products.spec.ts), [products.service](../project/src/modules/products/products.service.spec.ts), [public-catalog](../project/src/modules/products/public-catalog.spec.ts) |
| reviews | [reviews.service](../project/src/modules/reviews/reviews.service.spec.ts) |
| statistics | [statistics.service](../project/src/modules/statistics/statistics.service.spec.ts) |
| units | [publication-requests](../project/src/modules/units/publication-requests/publication-requests.spec.ts), [units-media.service](../project/src/modules/units/units-media.service.spec.ts) |
| HTTP integration | [notification-ownership.e2e](../tests/integration/notification-ownership.e2e.spec.ts) |

## Scope

| Type | Scope |
| --- | --- |
| Unit and service | Environment validation, error formatting, JWT and guard behavior, auth rules, catalog, availability, pricing, quotes, finance, reviews, notifications, statistics and related business rules. Repository and SQL doubles isolate services. Image tests also exercise Sharp and temporary files. |
| HTTP integration and API | CORS, auth and staff provisioning use in-process Nest apps with Supertest and selected doubles. The notification test verifies the HTTP 404 and absence of a write for another client, plus a successful owned update. |
| Database and Redis integration | Migration-chain tests create temporary PostgreSQL databases, run fresh and upgrade paths and test integrity. Redis tests verify concurrent increments, expiry and recovery with a real Redis server. |
| Backend E2E | The database-backed auth suite boots the Nest app against migrated PostgreSQL and real Redis with test-prefixed keys. It exercises identity, authorization, catalog, checkout, fulfillment, insurance and payout workflows. The suite overrides WhatsApp delivery. |
| Browser and live services | Browser E2E and real GREEN-API or FCM delivery suites were not found. |

## Run locally

Use Node.js 22 to match CI. Run `npm ci`. Start disposable PostgreSQL and Redis instances, for example with `docker compose up -d` using [the local service definitions](../docker-compose.yml). Export the test connection variables in the shell that starts Jest. Plain npm test scripts do not load a local environment file for the migration spec.

- Export `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USER`, `DATABASE_PASSWORD`, `REDIS_HOST` and `REDIS_PORT`. The migration-chain spec hardcodes loopback for PostgreSQL, so expose the disposable database locally. The PostgreSQL user needs permission to create and drop temporary databases from the `postgres` maintenance database. The suite generates the test database names.
- Redis must accept local test connections. Tests create namespaced keys and clean up their dedicated keys. Local setup names are listed in [.env.example](../.env.example). The database-backed auth suite supplies auth and integration fixture values in setup.

```sh
npm test -- --runInBand
npm run test:e2e
npm test -- --runInBand --testPathIgnorePatterns=e2e
npm test -- --runInBand tests/integration/notification-ownership.e2e.spec.ts
npm test -- --runInBand --coverage
```

The first command discovers every `*.spec.ts`. The second selects files with `e2e` in the matched path and overlaps the first. The third excludes those specs for a unit and service run without databases. Coverage is optional and has no enforced threshold.

## Validation results

The 6 December 2026 repository reorganization was verified on Windows with Node.js 24.16.0, disposable PostgreSQL 14, and a disposable Memurai instance. The full Jest run passed 36 suites and 300 tests. The E2E command passed 7 suites and 72 tests. Lint, TypeScript checking, the Nest build, and frontend Swagger validation passed. The compiled TypeORM CLI applied 25 migrations to a fresh database. The compiled NestJS process returned HTTP 200 from its health endpoint, and the live OpenAPI document matched the root JSON and frontend YAML.


Local run on 3 December 2026 after the deliverables moved to the repository root, using Node.js 24.16.0 and local PostgreSQL and Redis. The CI runner is configured for Node.js 22.

| Run | Result |
| --- | --- |
| `npm test -- --runInBand` | 36 suites passed. 287 tests passed, 0 failed. |
| `npm run test:e2e` | 7 suites passed. 71 tests passed, 0 failed. |
| Swagger/Postman parity test alone | Passed. |
| `npm run lint` and `npm run build` | Both passed. |
| `npm run swagger:validate` | Passed. The frontend YAML has 110 paths. |
| Compiled TypeORM migration CLI | The previous local validation applied all 25 migrations to a fresh disposable PostgreSQL database. The Jest migration-chain suite passed again. |

The contract test verifies that the generated and served Swagger match the frontend YAML and that Swagger and the Auth Postman collection list exactly the registered `/api/v1` operations, excluding test fixture routes. The refreshed contract includes media, reviews, notifications, admin activity and statistics. The served and checked-in documents also passed an independent OpenAPI 3.1 structure check, embedded JSON Schema checks and local reference resolution. [Swagger and Postman contract test](../project/src/modules/auth/auth.database.e2e.spec.ts#L1759) · [Frontend API YAML](../Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml) · [Auth Postman collection](../tests/fixtures/Kanz-Tools-Auth.postman_collection.json)

The parity test checks that every registered operation appears and validates selected request examples. Full Postman execution and response-by-response schema validation remain open. Some older endpoints still have sparse schemas.

## Local load testing

### Progressive-stage status

| Stage | Status | Evidence |
| --- | --- | --- |
| 5 VUs | Passed | 2,914 requests; 0% HTTP failures; 100% checks passed |
| 10 VUs | Passed | 5,823 requests; 0% HTTP failures; 100% checks passed |
| 25 VUs | Passed | 14,545 requests; 0% HTTP failures; 100% checks passed |
| 50 VUs | Passed | 29,057 requests; 0% HTTP failures; 100% checks passed |

These four k6 stages completed without HTTP failures or interrupted iterations. The current scenario covers the health endpoint, login/session setup, product listing, unit listing, account-profile reads, and the read-only availability check. Four seeded CLIENT accounts were used; their access-token sessions were shared among VUs. Therefore, 50 VUs means 50 concurrent virtual users using four account identities, not 50 independent user accounts.

The request workload is primarily read-only after authentication. Login/session setup creates authentication session records. Checkout, payment, financial operations, and complete business workflows were not load-tested. These results do not establish production capacity or production readiness. No CPU or RAM measurements are reported for these stages.

### Verified progressive-stage measurements

| Metric | 5 VUs | 10 VUs | 25 VUs | 50 VUs |
| --- | ---: | ---: | ---: | ---: |
| HTTP requests | 2,914 | 5,823 | 14,545 | 29,057 |
| HTTP failures | 0% | 0% | 0% | 0% |
| Checks passed | 100% | 100% | 100% | 100% |
| Average latency | 8.45 ms | 8.66 ms | 8.62 ms | 8.76 ms |
| Median (p50) | 5.77 ms | 5.86 ms | 6.19 ms | 6.28 ms |
| p90 | 14.62 ms | 15.21 ms | 16.34 ms | 16.37 ms |
| p95 | 16.48 ms | 17.51 ms | 19.49 ms | 20.48 ms |
| p99 | 21.93 ms | 25.33 ms | 26.48 ms | 29.43 ms |
| Maximum latency | 441.03 ms | 379.81 ms | 330.38 ms | 336.95 ms |
| Throughput | 16.16 req/s | 32.29 req/s | 80.15 req/s | 159.69 req/s |
| Iterations | 727 | 1,453 | 3,635 | 7,263 |

Average latency is the arithmetic mean across measured requests; p95 and p99 indicate the latency below which 95% and 99% of requests completed. Throughput is the observed request rate, not a maximum-capacity estimate.

From 25 to 50 VUs, throughput increased from 80.15 to 159.69 req/s (about 99.2%) while request count nearly doubled. Average latency increased by 0.14 ms (about 1.6%), p95 by 0.99 ms (about 5.1%), and p99 by 2.95 ms (about 11.1%). There were no HTTP failures at either stage. This describes the tested workload only and does not establish behavior beyond 50 VUs or under write-heavy traffic.

The supplied k6 summary files are [5 VUs](../load-test-results/stage-5-20261205-233133-summary.json), [10 VUs](../load-test-results/stage-10-20261205-234224-summary.json), [25 VUs](../load-test-results/stage-25-20261206-001044-summary.json), and [50 VUs](../load-test-results/stage-50-20261206-001558-summary.json).

### Earlier workload environment and isolation (historical)

The earlier smoke and mutating Stage 1 tests used Grafana k6 2.4.0 against the application bound to loopback in test mode. PostgreSQL 14.24 used the disposable database `kanz_load_test_2026`, with all 25 migrations applied before the smoke test. Memurai listened on port `6379`, and the application used the isolated key prefix `kanz_load_test_2026:bae8a7bf629760f5:`. WhatsApp and FCM used test doubles, and an outbound HTTP guard blocked external requests. Checkout used `ONLINE_MOCK` only. No real external providers were contacted, and the business database `kanz_tools` was not accessed.

### Earlier smoke test (historical workload)

One virtual user sent 68 HTTP requests in approximately 61 seconds, with zero failures, timeouts, or unexpected 5xx responses. The run completed one `ONLINE_MOCK` checkout and replayed it with the same idempotency key. Aggregate latency was 20.83 ms at p95, 126.16 ms at p99, and 230.25 ms at maximum. This run checked functionality and environment isolation. It did not measure capacity.

### Earlier Stage 1 results (historical mutating workload)

Five virtual users ran for three minutes with a staggered start and paced requests. Five synthetic clients used separate carts and non-overlapping rental intervals. They completed five `ONLINE_MOCK` checkouts and five idempotent replays. The run sent **842 requests at 4.64 requests/s**, with **573 HTTP 200** and **269 HTTP 201** responses. There were zero failed requests, timeouts, unexpected 5xx responses, or business conflicts.

| Endpoint group | Requests | p50 ms | p90 ms | p95 ms | p99 ms | Max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Authentication | 5 | 228.88 | 245.77 | 250.30 | 253.92 | 254.82 |
| Catalog | 162 | 2.79 | 4.93 | 6.53 | 7.86 | 19.38 |
| Availability | 82 | 4.09 | 7.07 | 10.00 | 31.47 | 54.35 |
| Cart | 299 | 10.72 | 20.63 | 23.79 | 57.49 | 117.51 |
| Quotes | 172 | 8.07 | 18.46 | 22.15 | 27.65 | 36.26 |
| Checkout including replays | 10 | 12.42 | 33.84 | 45.11 | 54.13 | 56.38 |
| Order reads | 73 | 5.35 | 9.28 | 17.88 | 81.93 | 93.60 |
| Owner earnings | 39 | 3.89 | 8.00 | 8.66 | 9.85 | 9.94 |
| **Aggregate** | **842** | **5.56** | **17.42** | **22.17** | **76.51** | **254.82** |

Authentication and Checkout had too few samples for robust tail percentiles. Checkout timings combine first submissions and replays. The owner earnings requests exercised the clients' own empty payout histories. Synthetic account provisioning used mocked OTP delivery before the timed run. The Stage 1 script authenticated with passwords and did not measure OTP outbox delivery or retries. The request rate reflects the scripted pacing and does not establish maximum throughput.

### Earlier Stage 1 resource observations

| Component | Stage 1 observation |
| --- | --- |
| Application | 336 MiB peak sampled RSS and 7.02 seconds of CPU time. |
| k6 | Approximately 32 MiB peak sampled working set. |
| Host | 7–32% sampled CPU. Nine coarse samples recorded 765–1,315 MiB of available RAM. A separate one-second sampler retained a minimum of 548 MiB. |
| PostgreSQL | Approximately 243 MiB combined peak sampled working set. Five connections at peak including the observer, with at most two active queries sampled. No sampled lock waits or connection-pool waiters. |
| Memurai | Approximately 18 MiB peak sampled working set. |

The coarse samples do not establish sustained pressure at 548 MiB. The fast sampler retained only the minimum, so its duration is unknown. These memory figures are sampled peaks. No positive evidence of a memory leak was found in that earlier run. The measurements do not rule one out because the runs did not retain a continuous Node heap or RSS time series. These resource observations are not measurements from the four progressive stages above.

### Earlier post-test resource investigation (historical)

The host had 7.84 GiB of OS-visible physical RAM. Six post-test samples showed 1,118–1,174 MiB of available RAM, and committed memory was approximately 63% of the commit limit. VS Code and Chrome materially contributed to memory usage in the post-test snapshot. The audit found no Windows Resource Exhaustion Detector events during the earlier Stage 1 window. Post-test paging was intermittent and did not establish sustained page-file thrashing. Paging counters were not retained during that load run. These observations are historical and do not describe the four progressive stages above.

### Earlier Stage 1 checkout integrity (historical)

Stage 1 added five orders, five paid `ONLINE_MOCK` payments, five order items, five booking blocks, ten delivery tasks, five initial `PENDING` order history records, and five idempotency records. Each replay returned the original order ID. The persisted records matched the five successful checkouts, and no overlapping bookings, duplicate writes, or partial checkout records were detected. The original smoke-test order remained in the baseline totals.

### Scope and limitations

The earlier Stage 1 was a controlled five-user mutating test and did not include a synchronized same-unit booking race. The newer 5-, 10-, 25-, and 50-VU results above cover a separate read-focused scenario, not Checkout or other business mutations. Browser flows, live vendor delivery, write-heavy load testing, testing above 50 VUs, and a production-like deployment smoke test remain open. [Performance evidence](../PERFORMANCE_OPTIMIZATION.md)

## Coverage gaps

Add database-backed HTTP coverage for duplicate reviews and notification reads across persisted accounts. Extend HTTP coverage for statistics and activity logs. The new ownership spec isolates repository behavior, so it leaves actual notification persistence to separate integration coverage. Browser flows, live vendor delivery, write-heavy load testing, testing above 50 VUs, and a production-like deployment smoke test remain open. [Performance results](../PERFORMANCE_OPTIMIZATION.md) · [CI/CD](../ci-cd/ci-cd.md)
