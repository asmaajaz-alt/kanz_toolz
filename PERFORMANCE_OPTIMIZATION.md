# Performance Optimization

## 1. Performance Architecture

The project uses a separate React client connected to a Node.js API. PostgreSQL handles the main business data, queries, transactions, and aggregations, while Redis manages authentication counters and rate limiting.

Media files are processed and optimized during upload, then stored on the API filesystem. OTP delivery uses a PostgreSQL-based outbox mechanism, while Firebase Cloud Messaging (FCM) handles browser push notifications.

These components work together to support efficient data access, resource management, and request processing.

[System architecture diagram](Final-Deliverables/diagrams/system-architecture.png)

## 2. Implemented Performance Optimizations

### 2.1 Cursor-Based Pagination

The API uses cursor-based pagination for supported list endpoints to retrieve records in smaller, controlled batches instead of loading large datasets at once.

- The shared pagination DTO uses a default page size of 25 records.
- The maximum allowed page size is 100 records.
- Clients use the returned cursor to request the next batch.
- Several list queries use descending timestamps with an ID tie-breaker to provide consistent ordering.

This reduces unnecessary data retrieval and helps control database workload and memory usage.

### 2.2 Optimized Database Queries

Database access is optimized through focused SQL queries and reduced unnecessary database round trips.

- Protected requests retrieve the authenticated principal and its permission grants using a single SQL statement.
- Statistics use focused SQL aggregate queries instead of retrieving unnecessary records for calculations.
- Rental revenue calculations operate at order granularity to avoid duplicate totals caused by joins with order items.

These optimizations reduce unnecessary query work and improve data retrieval efficiency.

### 2.3 Image Processing and Media Optimization

The project uses Sharp to process and optimize uploaded images.

Implemented techniques include:

- Converting uploaded images to WebP format.
- Enforcing image size and pixel-dimension limits.
- Using disk-backed staging during image processing.
- Streaming media files from disk instead of loading entire files into memory.
- Applying immutable cache headers to public media.
- Using `private, no-store` cache directives for private media.

These techniques help reduce image storage size, manage memory consumption, and improve media delivery.

### 2.4 PostgreSQL Indexing and Transaction Management

PostgreSQL indexes support frequently used lookups and ordered queries across different application modules.

The project also uses reservation exclusion constraints and transaction locks to protect concurrent booking and checkout operations and maintain data integrity.

These database mechanisms support reliable data access and consistent transaction processing.

### 2.5 Redis Authentication Rate Limiting

Redis is used to manage authentication rate limits through atomic operations.

This allows the application to track and control repeated authentication attempts while handling concurrent requests safely.

### 2.6 Firebase OAuth Token Caching

The Firebase Cloud Messaging sender caches its OAuth access token in application memory and reuses it while valid.

This avoids unnecessary token requests and reduces repeated authentication calls to the external Firebase service.

### 2.7 Batched Availability Queries

The authenticated `POST /api/v1/availability/check` endpoint now fetches eligibility and overlap results for a batch of physical units together. The focused benchmark recorded these SQL statement counts, including the authentication query.

| Units checked | Before | After |
| ---: | ---: | ---: |
| 1 | 6 | 2 |
| 10 | 51 | 2 |
| 50 | 251 | 2 |

| Focused benchmark scenario | Before p95 | After p95 |
| --- | ---: | ---: |
| 50 physical units | 176.3 ms | 12.5 ms |
| Mixed workload | 156.3 ms | 11.1 ms |

The benchmark measured an approximately 92.9% reduction in p95 latency in both scenarios. Cart evaluation and Checkout's transactional availability recheck still use the separate `evaluate` path. [Availability service](project/src/modules/availability/services/availability.service.ts) · [Availability spec](project/src/modules/availability/availability.service.spec.ts)

### 2.8 Statistics Query Reduction

The statistics summary previously ran eight SQL statements. It now runs seven by deriving `totalOrders` from the grouped order counts and eliminating the separate total-orders query. The verification run passed four focused tests, along with build, lint, TypeScript, and diff checks. No latency benchmark was recorded for this change. [Statistics service](project/src/modules/statistics/services/statistics.service.ts) · [Statistics spec](project/src/modules/statistics/statistics.service.spec.ts)

### 2.9 Password Reset and Session Integrity

Password reset changes the password and increments `authVersion` in the same transaction, invalidating previously issued access and refresh tokens. Database-backed tests verified that old access and refresh tokens returned HTTP 401, the old password was rejected, and the new password worked. The tests also exercised concurrent refresh and reset and verified rollback when the refresh write failed. This work improves authentication security and session integrity. Throughput was not measured for this path. [Auth service](project/src/modules/auth/services/auth.service.ts) · [Database-backed auth spec](project/src/modules/auth/auth.database.e2e.spec.ts)

### 2.10 Firebase Request Deadlines

Both Firebase OAuth and FCM requests have configurable deadlines that default to five seconds per request. Values from one to thirty seconds are supported. The actual environment validation accepts integer millisecond settings from 1 to 30,000, so it also permits subsecond deadlines. Automated tests cover provider timeout behavior. Checkout saves internal notifications within its transaction and attempts push delivery after commit where applicable. The load tests mocked provider calls, so Stage 1 provides no external provider latency measurements. [FCM sender](project/src/modules/notifications/services/fcm-push.sender.ts) · [Environment validation](project/src/config/env.validation.ts) · [Notifications spec](project/src/modules/notifications/notifications.service.spec.ts) · [Checkout service](project/src/modules/orders/checkout/services/checkout.service.ts)

## 3. Implementation Evidence and Code References

The following references identify implementation code and the automated tests that exercise it.

| Optimization Area | Implementation Reference |
| --- | --- |
| Cursor-based pagination | [Pagination helper](project/src/common/pagination/cursor-pagination.ts), [Order list query](project/src/modules/orders/customer-orders/dto/order-list-query.ts), [Notifications service](project/src/modules/notifications/services/notifications.service.ts) |
| Account lookup and permissions | [JWT strategy](project/src/modules/auth/auth.strategy.ts) |
| Redis authentication throttling | [Redis rate limiting](project/src/modules/auth/auth-rate-limit.ts) |
| Image processing and validation | [Image processing](project/src/modules/media/image-processing.ts) |
| Media streaming and storage | [Media controller](project/src/modules/media/controllers/media.controller.ts), [Media service](project/src/modules/media/services/media.service.ts) |
| PostgreSQL indexes | [OTP and token indexes](project/src/database/migrations/1790000000000-phase2-auth-integrity.ts), [Publication requests](project/src/database/migrations/1820000000000-publication-requests.ts), [Activity logs and device tokens](project/src/database/migrations/1950000000000-activity-logs-and-device-tokens.ts) |
| Reservation and transaction integrity | [Initial schema](project/src/database/migrations/initial-schema.sql.ts), [Checkout service](project/src/modules/orders/checkout/services/checkout.service.ts) |
| Batched availability queries | [Batch endpoint service](project/src/modules/availability/services/availability.service.ts#L22), [batch SQL and result assertions](project/src/modules/availability/availability.service.spec.ts#L162), [transactional Checkout recheck](project/src/modules/orders/checkout/services/checkout.service.ts#L81) |
| Statistics query reduction | [Summary queries](project/src/modules/statistics/services/statistics.service.ts#L15), [grouped order total](project/src/modules/statistics/services/statistics.service.ts#L60), [query-count assertions](project/src/modules/statistics/statistics.service.spec.ts#L22) |
| Password-reset session invalidation | [Transactional password reset](project/src/modules/auth/services/auth.service.ts#L176), [JWT version lookup](project/src/modules/auth/auth.strategy.ts#L57), [reset and session invalidation](project/src/modules/auth/auth.database.e2e.spec.ts#L342), [concurrent refresh](project/src/modules/auth/auth.database.e2e.spec.ts#L376), [rollback](project/src/modules/auth/auth.database.e2e.spec.ts#L400) |
| OTP outbox processing | [OTP outbox service](project/src/modules/auth/services/otp-outbox.service.ts), [Auth E2E test for encrypted event storage, publication, and one delivery to the mocked sender](project/src/modules/auth/auth.database.e2e.spec.ts#L228) |
| Firebase OAuth cache and OAuth/FCM deadlines | [FCM sender](project/src/modules/notifications/services/fcm-push.sender.ts), [request deadline](project/src/modules/notifications/services/fcm-push.sender.ts#L112), [timeout configuration](project/src/config/env.validation.ts#L187), [stalled-request tests](project/src/modules/notifications/notifications.service.spec.ts#L136), [post-commit delivery](project/src/modules/orders/checkout/services/checkout.service.ts#L160) |

## 4. Summary

Cursor-based pagination, a single-query principal lookup, batched availability checks, and deriving statistics totals from grouped order counts reduce database work. PostgreSQL indexes support queries, and transaction locks and reservation exclusion constraints protect booking integrity.

Sharp converts uploads to WebP with size and dimension limits. Disk staging, streamed delivery, and public and private cache directives control media resource use. Redis applies atomic authentication rate limits, and the PostgreSQL outbox handles OTP delivery and retries. The Firebase sender caches OAuth tokens and applies configurable deadlines to both OAuth and FCM requests. Checkout attempts push delivery after commit where applicable.

Password reset increments `authVersion` transactionally to invalidate existing sessions. This protects session integrity. The focused availability benchmark, historical mutating Stage 1 results, and newer read-focused load stages measure separate workloads.

## 5. Checkout Regression and Load-Test Evidence

PostgreSQL-backed Checkout regression tests verified that two clients competing for the same unit and rental interval produced one successful booking and one conflict. Replaying a checkout with the same idempotency key returned the original result. Reusing the key with a different payment method was rejected. An injected write failure exercised transaction rollback and verified that failed checkout attempts left no partial records. This correctness evidence came from database-backed regression tests. [Same-unit race and replay assertions](project/src/modules/auth/auth.database.e2e.spec.ts#L891) · [Injected payment failure and rollback assertions](project/src/modules/auth/auth.database.e2e.spec.ts#L1182)

### Verified read-focused load stages

| VUs | Requests | HTTP failures | Checks passed | Average | p95 | p99 | Throughput |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 2,914 | 0% | 100% | 8.45 ms | 16.48 ms | 21.93 ms | 16.16 req/s |
| 10 | 5,823 | 0% | 100% | 8.66 ms | 17.51 ms | 25.33 ms | 32.29 req/s |
| 25 | 14,545 | 0% | 100% | 8.62 ms | 19.49 ms | 26.48 ms | 80.15 req/s |
| 50 | 29,057 | 0% | 100% | 8.76 ms | 20.48 ms | 29.43 ms | 159.69 req/s |

The scenario covered the health endpoint, login/session setup, `GET /api/v1/products`, `GET /api/v1/units`, `GET /api/v1/account/me`, and `POST /api/v1/availability/check`. It was primarily read-only after authentication. From 25 to 50 VUs, throughput nearly doubled (80.15 to 159.69 req/s, approximately 99.2%). Average latency rose by 0.14 ms, p95 by 0.99 ms, and p99 by 2.95 ms; both stages reported zero HTTP failures. These measurements apply only to the tested read-focused scenario and do not establish maximum capacity or production readiness. Four seeded CLIENT accounts supplied JWT sessions shared across VUs, so 50 VUs did not represent 50 independent accounts. Checkout, payment, financial operations, and complete business workflows were not load-tested. No CPU or RAM measurements are reported for these runs. See the [full metrics and scope](test/testing.md#verified-progressive-stage-measurements).

The historical isolated smoke test ran at one virtual user and served 68 requests with zero failures. Historical Stage 1 ran five virtual users for three minutes and served 842 requests at 4.64 requests/s, with an aggregate p95 of 22.17 ms. Five checkouts and five idempotent replays succeeded with no unexpected errors or integrity failures. Stage 1 used non-overlapping booking intervals. These measurements describe the earlier mutating workload, not the read-focused stages above. [Historical load-test results and resource observations](test/testing.md#local-load-testing)

## 6. Evidence by Optimization

| Optimization | Implemented in code | Automated verification | Focused measurement | Historical Stage 1 coverage |
| --- | --- | --- | --- | --- |
| Cursor-based pagination | Shared cursor helpers and paginated lists | Catalog and order-list tests | No isolated measurement recorded | Catalog and order lists were read. Cursor traversal was outside the workload. |
| Principal and permission lookup | Single SQL principal lookup for protected routes | JWT, guard, and database-backed Auth tests | No isolated latency measurement recorded | Protected API requests exercised the lookup. |
| Batched availability | Batch endpoint plus separate cart and Checkout evaluation | Availability and database-backed Checkout tests | SQL counts and before/after p95 measured in a separate benchmark | Availability endpoint exercised. The Stage 1 fixture used a single unit. |
| Statistics aggregations | SQL summaries and derived total order count | Four focused Statistics tests | Statement count reduced from eight to seven. No latency benchmark recorded. | Statistics endpoint outside the workload. |
| Media processing and delivery | WebP conversion, upload limits, file streaming, and cache directives | Image processing and Media service tests | No isolated measurement recorded | Media uploads and streaming outside the workload. |
| PostgreSQL indexes and booking transactions | Indexed lookups, locks, and exclusion constraints | Migration, schema integrity, and Checkout regression tests | Individual index effects were not isolated | Normal Checkout and replay exercised. Same-unit contention was tested separately. |
| Redis authentication throttling | Atomic counters and expiry | Redis integration and authentication tests | No isolated comparison recorded | Successful Stage 1 login requests passed through the authentication rate limiter. Separate Redis and authentication tests cover limit exhaustion, expiry, and recovery after reconnecting. |
| Password reset and session integrity | Transactional password change and token invalidation | Database-backed reset, concurrency, and rollback tests | No throughput benchmark recorded | Password reset outside the workload. |
| OTP outbox | PostgreSQL-backed delivery and retries | Database-backed Auth tests with a sender double | No isolated measurement recorded | Fixture provisioning exercised mocked OTP delivery before the timed run. The Stage 1 script used password login and did not measure outbox delivery or retries. |
| Firebase OAuth cache and provider deadlines | Token reuse and bounded OAuth and FCM requests | Notifications and environment validation tests | Live provider latency was not measured | Providers were mocked. |
