# Kanz-Tools system design

Kanz-Tools is the API for a physical tool rental marketplace. Customers can rent equipment and can also list units they own. Company employees execute assigned fulfillment work. Administrators manage the catalog and operations.

Companion guides cover [testing](testing.md), [CI/CD](ci-cd.md), [performance](performance-optimization.md), [roles and permissions](role-permission-design.md) and [AI tools](ai-tools.md).

![Kanz-Tools system architecture](diagrams/system-architecture.png)

The [editable Graphviz source](diagrams/system-architecture.dot) renders with `dot -Tpng -Gdpi=144 docs/diagrams/system-architecture.dot -o docs/diagrams/system-architecture.png`.

## Components and boundaries

| Component | Responsibility |
| --- | --- |
| React client | Separate repository according to the submission overview. This checkout supplies the REST contract and integration notes, including Firebase Web SDK token registration. |
| NestJS 11 on Express | Modular monolith written in TypeScript. Controllers define routes and DTOs. Injected services implement business rules and orchestrate work. Modules group identity, catalog, orders, fulfillment, finance and reporting. |
| PostgreSQL and TypeORM | System of record for users and grants, products and physical units, carts and quotes, rentals, fulfillment, payments, payouts, reviews, notifications and activity. Services use repositories and targeted SQL. |
| Redis / ioredis | Auth rate-limit counters and dependency health checks. |
| Local media filesystem / Sharp | Uploads are staged on disk, transformed to WebP and stored under the configured upload directory. Database rows hold relative paths and metadata. |
| External messaging | GREEN-API sends WhatsApp OTPs. Google OAuth and FCM HTTP v1 provide optional browser push. |

Source and contracts are in the [application module](../src/app.module.ts), [package manifest](../package.json), [frontend handoff](PHASE-10-FRONTEND.md) and [Swagger snapshot](submission/swagger.json). The [ERD guide](submission/ERD.md) maps the database domains.

## HTTP and identity lifecycle

1. The client calls the versioned REST API under `/api/v1`. Express applies Helmet headers and the configured CORS policy. Swagger UI is mounted at `/docs`.
2. The global JWT guard authenticates protected endpoints. The Passport strategy checks the bearer access token and reloads the active, phone-verified principal and its current grants from PostgreSQL, including an auth-version check. Roles and permissions are enforced before the handler.
3. The global validation pipe transforms inputs and rejects unknown DTO fields. The controller delegates to a service, which checks ownership, assignment and workflow eligibility before reading or writing.
4. JSON success is wrapped in `{ "data": ... }`. The exception filter emits `{ "error": { "code": ..., "message": ..., "details": ... } }`. Media streams bypass the JSON envelope. The logging interceptor records requests.

Public catalog routes allow unauthenticated browsing. Private requests use a bearer token. Registration and password reset use OTP challenges. Login uses bcrypt password checks, and refresh rotates stored refresh tokens. The [bootstrap](../src/main.ts), [auth service](../src/modules/auth/auth.service.ts) and [authorization design](role-permission-design.md) show the configuration and access checks.

## Persistence and rental flow

- Listing links a physical unit to an owner and product variant. Publication approval and operational eligibility govern public catalog visibility.
- The customer builds a cart and requests a quote. Checkout uses the quote snapshot, checks eligibility, and transactionally creates the order, order items, unit reservations, tasks and payment. Idempotency and locking protect retries and conflicting writes. PostgreSQL's reservation exclusion constraint protects against overlapping blocks for a unit.
- Assigned employees perform delivery, return custody, inspection and settlement. Database lifecycle rules and services advance orders when the required events are recorded. The financial records include collection, insurance/refunds, owner obligations, payouts and ledger entries. Payments support cash and simulated online collection.
- TypeORM schema synchronization and startup migrations are disabled. The migration chain defines physical schema, constraints and lifecycle functions.

See [checkout](../src/modules/orders/checkout.service.ts), [business flows](submission/BUSINESS-FLOWS.md), [database module](../src/database/database.module.ts) and [migration data source](../src/database/data-source.ts).

## External and asynchronous work

- Auth writes an encrypted OTP event into PostgreSQL as part of the business transaction. An in-process poller claims due events and updates delivery or retry state around calls to the WhatsApp sender. [OTP outbox](../src/modules/auth/otp-outbox.service.ts) · [GREEN-API setup](GREEN-API-OTP-SETUP.md)
- Notifications are persisted in the business transaction. The caller can then send optional FCM push after commit. In-app notifications remain available when push is disabled or fails. Push delivery has no durable retry queue. [Notification service](../src/modules/notifications/notifications.service.ts) · [FCM sender](../src/modules/notifications/fcm-push.sender.ts)
- Local Compose defines PostgreSQL and Redis. Deployment and build boundaries are documented in [CI/CD](ci-cd.md).
