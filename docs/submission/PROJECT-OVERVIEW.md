# Kanz-Tools project overview

See the [technical submission documents](../system-design.md) for the current system design and [authorization matrix](../role-permission-design.md).

Kanz-Tools is a tool-rental backend. A customer selects physical units, receives a priced quote, and checks out. The company delivers the tools, collects a return, inspects them, settles insurance, and closes the order. Unit owners are paid from the rental amount only. The React client is a separate application. This repository is the NestJS API.

## Actors

- **CLIENT** rents tools and can also own units. Ownership is `units.owner_user_id`. There is no separate provider login.
- **EMPLOYEE** handles assigned delivery, return, inspection, insurance settlement, and technician visits. The employee profile is `employees.user_id`.
- **ADMIN** reviews publication requests, manages catalog and employees, assigns delivery, and approves payouts.
- **SUPER_ADMIN** manages admin accounts. The `/admin/admins` routes additionally require `admin.accounts.manage`. The `/super-admin/admins` routes require the role alone.

## Stack

NestJS 11, TypeORM, PostgreSQL, Redis, JWT, bcrypt, Helmet, class-validator, Sharp, and the FCM HTTP v1 API. The global prefix is `/api`, with URI version `1`, so routes are `/api/v1/...`. `src/main.ts` registers the validation pipe, exception filter, logging interceptor, and response envelope.

## Modular monolith

`src/app.module.ts` imports one module per business area: auth, users, catalog, media, packages, cart, availability, orders, payments, insurance, delivery, condition reports, technicians, reviews, notifications, activity logs, statistics, employees, finance, and admin. Controllers take HTTP input. Services own transactions and rules. TypeORM entities and SQL migrations own persistence. Cross-cutting guards and interceptors are global.

A modular monolith fits this project because checkout, delivery, inspection, and payout share one database transaction boundary. Splitting them into services would add network failure without a current scale requirement.

## Request lifecycle

1. `JwtAuthGuard` allows `@Public()` routes. Other routes require a bearer access token.
2. `JwtStrategy` checks the token and reloads the user from PostgreSQL, including `auth_version`, active status, and a verified phone.
3. `RolesGuard` requires one listed role. `PermissionsGuard` requires every listed permission. Either guard does nothing when its decorator is absent.
4. The controller calls a service. The service checks ownership and state.
5. JSON results pass through `ResponseEnvelopeInterceptor` and become `{ data }`. `StreamableFile` media responses stay raw. Errors pass through `AllExceptionsFilter` and become `{ error: { code, message, details } }`.

## Database

PostgreSQL is the system of record. `synchronize` and `migrationsRun` are false in `src/database/database.module.ts`. Migrations are applied with `npm run migration:run`. Money uses `numeric` values, not floating-point. Commission is stored on `order_items.platform_commission`. The ledger records financial events. `unit_blocks` prevents overlapping reservations for one unit.

The `providers` table was removed. `publication_requests` replaced the older category and product request tables.

## Redis

Redis is used for authentication rate limits and the health check. It is not a catalog cache and it is not a job queue. See `src/modules/auth/auth-rate-limit.ts` and `src/health/health.service.ts`.

## Images

`POST /api/v1/media` accepts an upload from CLIENT, ADMIN, or SUPER_ADMIN. Sharp converts it to WebP and stores it under `MEDIA_UPLOAD_DIR`. The database stores a relative path. Reads resolve that path inside the upload root. A public image response requires the file to be linked to a publicly listed unit.

## Notifications

Every notification is inserted in PostgreSQL first. After the business transaction commits, `FcmPushSender` may send a browser web push. Missing Firebase credentials disable push and leave the in-app row in place. There is no retry queue. Migration `195` adds `activity_logs` and `fcm_device_tokens`; it is registered and has not been applied to a live database in this work.

## Main interactions

Checkout creates the order, unit blocks, delivery and return tasks, and the payment. Online mock payment can be collected in that same transaction. Delivery assignment, dispatch, and handover move the order. Return pickup and inspection let `advance_customer_order` move a received order toward `CLOSED`. Insurance settlement and a later online payment confirmation can also call that function. Payout approval and confirmation pay the owner. Reviews are optional and only exist for a closed order item.
