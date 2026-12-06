# Kanz-Tools Backend Project Documentation

## 1. Purpose and scope

Kanz-Tools is a backend system for renting physical tools. It manages the tool catalog, owner publication requests, physical-unit inventory, customer carts and packages, availability, quotes and checkout, delivery and return workflows, payments, insurance, technician visits, payouts, notifications, reviews, and administration.

The implemented design is a modular NestJS monolith with PostgreSQL as the system of record. The React client is outside this repository.

## 2. Main actors and roles

- **Guest:** Reads public categories, products, variants, units, delivery catalog data, and public unit reviews/media.
- **CLIENT:** Registers and rents tools; submits owner publication requests; manages addresses, cart, custom packages, quotes, checkout, notifications, and reviews. A client account can also own provider-supplied units; provider is a capability, not a separate role.
- **EMPLOYEE:** Handles assigned delivery, return, condition inspection, insurance settlement, and technician visits.
- **ADMIN:** Operates catalog and unit moderation, publication requests, employee workflows, delivery assignment, delivery zones, technician assignment, payouts, and company-owned inventory.
- **SUPER_ADMIN:** Manages admin accounts and may perform admin-account operations that require `admin.accounts.manage`.

The database roles are `CLIENT`, `EMPLOYEE`, `ADMIN`, and `SUPER_ADMIN`. There is no separate provider account role.

## 3. Technology stack

- **NestJS 11:** Controllers, dependency injection, global guards, validation, filters, and interceptors.
- **TypeScript:** Application implementation and DTO validation.
- **PostgreSQL / TypeORM:** Entities, transactions, migrations, constraints, and exclusion constraints.
- **JWT:** Access and refresh authentication; refresh families and access-token revocation are persisted.
- **bcrypt:** Password hashing.
- **Redis:** Authentication rate limiting and health-check support.
- **Sharp:** Local image processing and WebP conversion.
- **class-validator/class-transformer:** DTO validation and transformation.
- **Helmet and CORS configuration:** HTTP security.
- **Firebase/FCM HTTP v1:** Optional browser push delivery. In-app notifications remain available if push credentials or delivery fail.

## 4. Architecture

The application is a modular monolith. `project/src/app.module.ts` registers modules for authentication, users, categories, products, units, media, packages, cart, availability, orders, payments, insurance, delivery, condition reports, technicians, reviews, notifications, activity logs, statistics, employees, finance, and administration.

HTTP flow:

1. `JwtAuthGuard` validates public/private route access.
2. `RolesGuard` and `PermissionsGuard` enforce role and permission decorators.
3. Controllers validate DTO input and call services.
4. Services perform transactions and preserve state-transition rules.
5. TypeORM entities and PostgreSQL migrations persist and constrain state.
6. `ResponseEnvelopeInterceptor` wraps JSON success values as `{ "data": ... }`.
7. `AllExceptionsFilter` wraps errors as `{ "error": { "code", "message", "details" } }`.

The API uses the global `/api` prefix and URI API version `1`; implemented routes are `/api/v1/...`.

## 5. Database architecture

PostgreSQL is the system of record. `synchronize` is false and `migrationsRun` is false; migration execution is explicit. The migration chain is registered in `project/src/database/database.module.ts`.

Important database areas:

- Identity: users, employees, roles, permissions, OTP challenges, password-reset grants, refresh tokens.
- Catalog: categories, products, variants, media, publication requests, and physical units.
- Cart and checkout: carts, cart lines, cart line items, packages, quotes, quote items, orders, order lines, and order items.
- Availability: `unit_blocks` with unit-specific overlapping-range protection.
- Fulfillment: delivery zones, company locations, order tasks, return custody events, condition reports, insurance decisions and settlements.
- Payments and finance: payments, cash remittances, idempotency keys, payouts, payout items and confirmations, ledger entries.
- Technicians: technician profiles, fee settings, reservations, assignment history, visit evidence and refunds.
- Operations: notifications, outbox events, activity logs, FCM device tokens, and reviews.

Money is stored with PostgreSQL `numeric` types. Commission and owner amounts are numeric snapshots. PostgreSQL constraints and triggers protect overlap, ownership, state, immutable snapshots, append-only evidence, and matching financial values.

## 6. Authentication and authorization

- Registration creates an unverified client account and a registration OTP.
- Login requires a verified phone and active account.
- Password reset uses a separate reset grant and revokes refresh sessions.
- Refresh tokens are opaque, family-based credentials; reuse revocation behavior is implemented.
- Access tokens carry user ID, roles, permissions, and employee state.
- Controllers use `@Public`, `@Roles`, and `@Permissions` decorators.
- Address and unit ownership are checked in services or resource guards.

Account status and auth-version invalidation are stored in PostgreSQL.

## 7. Important implemented workflows

### Catalog and publication

An owner submits a physical-tool publication request without choosing a category, product, or variant. An admin or super admin reviews it, chooses existing catalog records or creates missing records, and creates one physical unit owned by the requesting user. The unit starts approved but remains unavailable until shipment receipt. No separate provider role or activation workflow exists.

### Catalog and physical units

Admins manage categories, products, variants, and company-owned units. Owners manage their own units and price review requests. Unit state includes approval, operational status, and shipment/receipt status.

### Cart and availability

Clients create one active cart, add individual units or packages, update cart periods/address/technician requests, and remove items. Availability is checked per physical unit against existing booking blocks and overlapping items in the current cart. Cart mutations do not create `unit_blocks`.

### Quote and checkout

The quote service creates a server-priced, expiring snapshot from the cart. Confirmation creates an order and payment atomically, allocates unit blocks and fulfillment tasks, and applies the selected payment method. `ONLINE_MOCK` is marked paid immediately; `CASH` remains pending until actual handover/collection evidence.

### Delivery and return

Admins assign delivery and return employees. Employees dispatch outbound tasks and record handover. Return pickup, company arrival, condition evidence, and insurance settlement follow auditable append-only records. Order state advances when the database/service prerequisites are complete.

### Insurance and technicians

Insurance settlement compares the physical return report, original payment, and order item insurance amount. Technician reservations, assignment history, visit outcomes, failed-visit fee decisions, and refunds are implemented where supported by the migration chain.

### Payments and payouts

The online mock payment path validates and records payment collection with idempotency. Cash collection is tied to assigned delivery tasks and remittance records. Payout obligations are derived per owner from order items. Admin approval and disbursement confirmation are protected by verified customer collection and ledger constraints.

### Notifications and reviews

Notifications are persisted before push delivery. FCM delivery is optional and is not allowed to roll back business changes. Customers can submit tool reviews only for eligible closed order items; public review reads are restricted to publicly listed units.

## 8. Implemented but explicitly incomplete or unconfigured integrations

- Redis availability depends on deployment configuration.
- Firebase push depends on credentials and environment configuration.
- OTP delivery uses the configured outbox/poller and external GREEN-API integration; there is no separate durable notification queue for other events.
- Migration `195` adds activity logs and FCM device tokens. It is registered in the migration chain, but this documentation does not assert that it has been applied to a live database.
- Local media storage is configured through `MEDIA_UPLOAD_DIR`; object storage is not implemented.
- OTP delivery has outbox and configured providers, but live delivery behavior depends on environment credentials and provider configuration.
- Bank-transfer payout is retained for historical compatibility; the active payout obligations and confirmation flow use `CASH` or `ONLINE_MOCK`.
- This documentation describes implemented code and migration behavior; it does not assert that migrations have been executed against a particular deployed database.

## 9. API conventions

- Public routes use `@Public()`.
- Authentication uses bearer JWT access tokens.
- Path IDs use UUID validation.
- Cursor pagination uses `cursor` and `pageSize` unless a management route uses its implemented management pagination contract.
- JSON success responses use `{ "data": ... }`.
- JSON errors use `{ "error": { "code", "message", "details" } }`.
- Media retrieval can return raw image bytes and is not always a JSON success envelope.
