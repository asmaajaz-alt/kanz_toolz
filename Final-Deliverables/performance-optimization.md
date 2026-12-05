# Performance Optimization

## 1. Performance Architecture

The project uses a separate React client connected to a Node.js API. PostgreSQL handles the main business data, queries, transactions, and aggregations, while Redis manages authentication counters and rate limiting.

Media files are processed and optimized during upload, then stored on the API filesystem. OTP delivery uses a PostgreSQL-based outbox mechanism, while Firebase Cloud Messaging (FCM) handles browser push notifications.

These components work together to support efficient data access, resource management, and request processing.

[System design](system-design.md)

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

## 3. Implementation Evidence and Code References

The following source files contain the implemented performance-related functionality:

| Optimization Area | Implementation Reference |
| --- | --- |
| Cursor-based pagination | [Pagination helper](../src/common/pagination/cursor-pagination.ts), [Order list query](../src/modules/orders/customer-orders/dto/order-list-query.ts), [Notifications service](../src/modules/notifications/services/notifications.service.ts) |
| Account lookup and permissions | [JWT strategy](../src/modules/auth/auth.strategy.ts) |
| Redis authentication throttling | [Redis rate limiting](../src/modules/auth/auth-rate-limit.ts) |
| Image processing and validation | [Image processing](../src/modules/media/image-processing.ts) |
| Media streaming and storage | [Media controller](../src/modules/media/controllers/media.controller.ts), [Media service](../src/modules/media/services/media.service.ts) |
| PostgreSQL indexes | [OTP and token indexes](../src/database/migrations/1790000000000-phase2-auth-integrity.ts), [Publication requests](../src/database/migrations/1820000000000-publication-requests.ts), [Activity logs and device tokens](../src/database/migrations/1950000000000-activity-logs-and-device-tokens.ts) |
| Reservation and transaction integrity | [Initial schema](../src/database/migrations/initial-schema.sql.ts), [Checkout service](../src/modules/orders/checkout/services/checkout.service.ts) |
| Optimized statistics queries | [Statistics service](../src/modules/statistics/services/statistics.service.ts) |
| OTP outbox processing | [OTP outbox service](../src/modules/auth/services/otp-outbox.service.ts) |
| Firebase push notifications | [FCM sender](../src/modules/notifications/services/fcm-push.sender.ts) |

## 4. Summary

The project implements several performance-oriented techniques across its backend and database layers.

These include cursor-based pagination, optimized SQL queries, PostgreSQL indexing, image compression using Sharp and WebP, streamed media delivery, Redis-based authentication rate limiting, and Firebase OAuth token caching.

Together, these implementations help reduce unnecessary database operations, manage server resources, optimize media handling, and improve the efficiency of API request processing.