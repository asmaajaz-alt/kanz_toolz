# Performance

See the [current performance review](../performance-optimization.md) for code references, bottlenecks and measurement gaps.

Nothing in this audit measured latency, throughput, or query plans. The notes below describe what the code does.

## Implemented

- **Pagination.** List endpoints use `CursorQueryDto` in `src/common/pagination/cursor-pagination.ts`. The page size defaults to 25 and stops at 100. The cursor compares `createdAt` and `id`, so a page stays stable when a newer row is inserted.
- **Indexes.** Migrations add lookup and cursor indexes for OTP challenges, refresh tokens, units by owner, publication requests, payouts, return events, technician assignment history, activity logs, and device tokens. Foreign keys in the initial schema also create PostgreSQL indexes where PostgreSQL does that for primary keys and unique constraints.
- **Reservation conflicts.** `unit_blocks` uses an exclusion constraint on `unit_id` and `blocked_period`. Two overlapping reservations for the same unit fail in the database, not only in application code.
- **Transactions.** Checkout, payment confirmation, delivery changes, insurance settlement, and payouts run inside `dataSource.transaction`.
- **Images.** Sharp resizes uploads and writes WebP. Public image responses set a long immutable cache header. Private responses use `private, no-store`. Processing happens in the upload request.
- **Statistics.** `StatisticsService.summary` uses separate aggregate queries. Rental revenue is not joined to order items, so the sum is not multiplied by the item count. The endpoint is admin-only and is not cached.
- **Rate limits.** Auth issuance, verification, login, and password reset use Redis counters in `src/modules/auth/auth-rate-limit.ts`. A Redis failure is reported as unavailable rather than silently allowing the call.
- **Selective loading.** Catalog and order services generally query the columns they need. JwtStrategy loads the principal with one SQL statement instead of a chain of repository calls.

## Not implemented

- Redis does not cache catalog, quotes, or statistics. There is no cache invalidation strategy because there is no read cache.
- No k6 or other load test is in the repository.
- FCM sending and Sharp processing stay on the request path. Push failure is caught. A slow Google call can still delay the HTTP response after the database commit.
- Statistics queries are sequential. They are bounded aggregates, not N+1 entity loads.
- `IN_RENTAL` exists in the status enum and is not the normal application transition. That does not by itself create a query problem.

## Practical limits

Cursor pagination and the unit exclusion constraint are the two protections that matter under concurrent checkout. They are implemented. Their runtime cost has not been measured here.
