# Performance optimization

## 1. Current Performance Architecture

A separate React client consumes a Node.js API. PostgreSQL handles most business reads, writes and aggregation. Redis handles authentication counters. Media is stored on the API filesystem and optimized at upload. OTP delivery uses a PostgreSQL outbox; FCM delivery can be awaited on the originating request after commit. [System design](system-design.md)

## 2. Implemented Optimizations

- Cursor-enabled list endpoints use bounded pages. The shared DTO defaults to 25 and caps at 100. Consumers use the returned cursor, with several lists using a descending timestamp and ID tie-breaker.
- Protected requests use a single SQL statement to retrieve the current principal and grants. Statistics compute aggregates with focused SQL queries, including rental revenue at order granularity to avoid item-join duplication.
- Media uploads use disk-backed staging, Sharp WebP encoding and size/pixel controls. Downloads stream from disk. Public media uses an immutable cache policy, and private reads use `private, no-store`.
- PostgreSQL indexes support targeted lookups and ordered reads. Reservation exclusion and transaction locks protect concurrent writes. These are integrity controls with performance tradeoffs.
- Redis performs auth throttling atomically. The FCM sender also caches its OAuth token in process. Application-level catalog, quote and statistics result caching is absent.

## 3. Evidence and Code References

| Area | Source |
| --- | --- |
| Cursor contract and concrete query | [Pagination helper](../src/common/pagination/cursor-pagination.ts), [order list query](../src/modules/orders/order-list-query.ts), [notifications](../src/modules/notifications/notifications.service.ts) |
| Account lookup and throttling | [JWT strategy](../src/modules/auth/auth.strategy.ts), [Redis throttling](../src/modules/auth/auth-rate-limit.ts) |
| Image controls and HTTP streaming | [Media controller](../src/modules/media/media.controller.ts), [image processing](../src/modules/media/image-processing.ts), [storage service](../src/modules/media/media.service.ts) |
| Index examples | [OTP and token indexes](../src/database/migrations/1790000000000-phase2-auth-integrity.ts), [publication requests](../src/database/migrations/1820000000000-publication-requests.ts), [activity and device tokens](../src/database/migrations/1950000000000-activity-logs-and-device-tokens.ts) |
| Reservation and reporting | [Initial schema](../src/database/migrations/initial-schema.sql.ts), [checkout](../src/modules/orders/checkout.service.ts), [statistics](../src/modules/statistics/statistics.service.ts) |
| External calls | [OTP poller](../src/modules/auth/otp-outbox.service.ts), [FCM sender](../src/modules/notifications/fcm-push.sender.ts) |

## 4. Identified Bottlenecks

- Hot units or quotes may cause database lock waits under concurrent checkout. Protected read traffic shares PostgreSQL with transactional workflows because each protected call reloads the principal.
- Uploads consume CPU, native image buffers and temporary disk capacity during requests. A multi-instance deployment would need shared media storage or a storage backend accessible from every API instance.
- Statistics execute multiple aggregates sequentially. Notifications make an unread-count query in addition to retrieving the page. Push delivery iterates devices sequentially and can extend request latency after the commit.
- Frontend source and build output are outside this checkout, so lazy loading, code splitting, client caching and bundle size are unverified. The API bootstrap has no explicit response compression middleware. Compression at a deployment proxy is unverified. [Bootstrap](../src/main.ts)

## 5. Recommended Improvements

1. Capture endpoint latency and resource usage for catalog browsing, simultaneous checkout, image upload and statistics. Inspect PostgreSQL execution plans and lock waits with representative fixtures before changing indexes or transaction boundaries.
2. Measure the impact of post-commit FCM calls and move them to durable background work if they materially affect response times. Compare CPU, peak memory and disk usage across image sizes and concurrent uploads.
3. Review frontend bundles and cache headers in the separate React project. Evaluate compression at the hosting layer once that deployment is defined.

## 6. Performance Testing and Results

No load-testing suite or performance benchmark was found. The [Redis integration spec](../src/modules/auth/auth-rate-limit.redis.e2e.spec.ts) checks correctness under concurrent requests, and the [database-backed suite](../src/modules/auth/auth.database.e2e.spec.ts) exercises checkout and database integrity. These assertions do not measure throughput, latency, memory or query plans. See [testing](testing.md) for execution results.
