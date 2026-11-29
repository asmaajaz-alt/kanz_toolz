# Kanz-Tools — Backend Evaluation Criteria & Verification Checklist

**Purpose:** Use this checklist to design, implement, test, and review the backend against the bootcamp evaluation areas. A feature is not complete merely because its endpoint returns a success response; its validation, authorization, persistence, failure behavior, and tests must also be verified.

## 1. API Design

### Expected
- Consistent REST resource naming and HTTP methods.
- API versioning through `/api/v1`.
- Correct HTTP status codes for success and failure cases.
- DTO-based request validation.
- Global ValidationPipe configured with `whitelist`, `forbidNonWhitelisted`, and `transform`.
- Consistent success envelope: `{ "data": ... }`.
- Consistent error envelope: `{ "error": { "code", "message", "details" } }`.
- Swagger/OpenAPI accurately documents paths, methods, DTOs, constraints, authentication, permissions, status codes, examples, and error responses.
- Cursor pagination is consistent across list endpoints.
- Checkout and financial operations safely handle duplicate/retried requests with idempotency keys.

### Kanz-Tools verification
- Compare implemented routes against the supplied OpenAPI YAML; report missing, extra, or mismatched operations.
- Verify invalid fields are rejected rather than silently accepted.
- Verify response schemas match Swagger examples.
- Verify 400/401/403/404/409/422/429 responses where applicable.
- Verify conflicts such as unavailable units and invalid order transitions return a clear conflict/error response.

## 2. Architecture & Design

### Expected
- Modular Monolith architecture with clear module boundaries and responsibilities.
- Controllers handle HTTP concerns; Services implement business use cases; repositories/data-access components handle persistence where appropriate.
- Dependency Injection is used consistently.
- Avoid giant services/controllers and duplicated business logic.
- Avoid circular module dependencies and hidden cross-module coupling.
- Use appropriate design patterns only where they solve a real project need.
- Centralize cross-cutting concerns such as validation, authentication, authorization, logging, and exception handling.
- Keep business rules out of controllers and avoid relying on frontend enforcement.

### Kanz-Tools verification
- Review module boundaries for Auth, Users/Owner capability, Catalog, Units, Packages, Cart, Availability, Orders, Delivery, Payments, Insurance, Payouts/Finance, Technicians, Reviews, Notifications, and Admin/Employees.
- Verify ownership and assigned-employee checks are enforced in backend services/guards.
- Verify Order, Payment, Insurance, Delivery Task, and Payout have separate state machines.
- Verify state transitions are explicit and audited.

## 3. Performance & Scalability

### Expected
- Avoid N+1 database query patterns.
- Add indexes for common filters, joins, foreign keys, and lookup paths based on actual queries.
- Use pagination rather than unbounded list endpoints.
- Select only required columns and avoid unnecessarily loading large relations.
- Use caching only where it is useful and has a clear invalidation strategy.
- Keep expensive or slow work out of synchronous request paths when appropriate.
- Measure performance rather than claiming optimization without evidence.

### Kanz-Tools verification
- Review catalog/product/provider/order query plans and indexes.
- Verify catalog cache-aside behavior and invalidation after Admin catalog changes.
- Verify cursor pagination is stable and does not duplicate/skip records under normal concurrent inserts.
- Verify availability checks remain correct under concurrent booking attempts.
- Use k6 or an equivalent repeatable load test for selected critical endpoints; record the scenario and results.

## 4. Background Processing

### Expected
- Use a queue for work that should not block the HTTP request, where appropriate.
- Jobs have clear payloads, retry/backoff behavior, and failure handling.
- Jobs are idempotent or protected against duplicate execution.
- Failed jobs can be inspected and retried safely.
- Do not claim a notification or other asynchronous action succeeded until the job is accepted/processed according to the chosen design.
- Critical database-to-event delivery uses an outbox or another reliable mechanism.

### Kanz-Tools verification
- Use BullMQ/Redis for suitable asynchronous work such as notifications.
- Verify retry behavior and prevent duplicate notifications/financial side effects.
- Verify outbox records are created in the same transaction as critical business changes and are safely published/retried.
- Keep in-process EventEmitter2 events separate from durable cross-process job delivery.

## 5. Database Engineering

### Expected
- Relational schema follows the approved ERD and business constraints.
- Migrations are version-controlled and reproducible.
- Seed data is deterministic and safe to rerun where intended.
- Foreign keys, unique constraints, check constraints, and indexes protect data integrity.
- Transactions protect multi-step operations that must succeed or fail together.
- Avoid destructive schema changes without a migration/rollback plan.
- Store money consistently; avoid floating-point arithmetic for financial calculations.
- Preserve historical price/financial snapshots where later edits must not alter past orders.

### Kanz-Tools verification
- PostgreSQL is started through Docker Compose and the app connects using environment variables.
- Run migrations from a clean database and verify the resulting schema.
- Verify rollback/recovery strategy for migrations where feasible.
- Test transaction rollback for checkout, order state changes, insurance settlement, payout, and ledger operations.
- Verify no overlapping active reservations can be created for the same physical unit.
- Verify ledger is append-only and financial entries cannot be duplicated.
- Verify commission is 15% of rental only and Provider entitlement is 85% of rental only.

## 6. Security

### Expected
- Passwords are hashed with a suitable password-hashing algorithm; never stored in plaintext.
- OTPs and refresh tokens are protected; enforce expiry, one-time use/rotation, and rate limits.
- Authentication and authorization are separate concerns.
- Enforce role-based and resource-level authorization on the backend.
- Validate and normalize user input; reject unexpected properties.
- Protect sensitive endpoints with throttling and secure headers.
- Do not expose secrets, tokens, password hashes, or sensitive internal errors in responses/logs.
- Use safe environment configuration; commit `.env.example`, never real `.env` secrets.
- Apply safe file upload validation if media uploads are implemented.

### Kanz-Tools verification
- Test phone + OTP registration/verification, resend cooldown, expiry, attempt limits, and password-reset flows.
- Test access-token expiry and refresh-token rotation/reuse rejection.
- Test CLIENT, ADMIN, SUPER_ADMIN, and EMPLOYEE access boundaries, including Super Admin Admin-account creation/soft deletion and Admin-only employee management.
- Test Provider profile ownership, read-only equipment-status/revenue access, and employee assigned-task-only access.
- Verify approved Provider equipment cannot be rented until Admin records Company receipt and acceptance; after acceptance the Provider cannot modify listings or access individual orders.
- Verify rental logistics use DELIVERY_TO_CLIENT and RETURN_PICKUP, with returned Provider-owned equipment remaining in Company custody between rentals.
- Verify only Damascus (50,000 SYP) and Rural Damascus (25,000 SYP) are configured and one fixed fee is snapshotted per rental order.
- Test that changing IDs in requests cannot access another user's order, unit, payout, report, or address.
- Verify rate limits for OTP/auth endpoints and safe error messages for account discovery-sensitive flows.

## 7. Testing & Quality

### Expected
- Unit tests for core services and business rules.
- Integration tests for database/repository behavior and transactions.
- E2E tests for important user journeys and authorization boundaries.
- Tests cover success, validation failures, unauthorized/forbidden access, not-found cases, conflicts, and duplicate requests.
- Tests are deterministic and do not depend on production services or real payment gateways.
- CI runs formatting/linting, tests, build, and OpenAPI validation.
- README explains setup, environment variables, scripts, migrations, seeds, and tests.

### Kanz-Tools minimum critical scenarios
- Auth: register, verify OTP, login, refresh, logout, resend OTP, forgot/reset password.
- Catalog: browse/search/filter, Admin category approval, and company-receipt gating for Provider equipment.
- Provider: submit equipment before handover, view own equipment status, aggregate earnings, and payout history, and cannot edit accepted equipment or access rental orders.
- Provider payout view includes aggregate amounts and payout history/status without individual order identifiers or renter data.
- Packages/cart: curated and custom packages, multi-provider package lines, price snapshots.
- Availability: reject overlapping unit reservations, including concurrent attempts.
- Checkout: correct single payment total, idempotency, and no duplicate order/payment on retry.
- Delivery: required DELIVERY_TO_CLIENT and RETURN_PICKUP tasks per rental order item; initial Provider-to-Company shipment/acceptance is a separate inventory workflow; only the assigned Employee can execute rental tasks.
- Cash collection: payment remains pending until actual collection is recorded by the assigned delivery Employee.
- Return/insurance: report only at RETURN_PICKUP; GOOD refunds full insurance; NOT_GOOD retains it; duplicate refund is prevented.
- Payout: Admin approval required; cash confirmation is Admin-only; ONLINE_MOCK is a server-side simulation with no external service or payout destination; confirmation is idempotent. Historical BANK_TRANSFER rows remain readable but new bank-transfer payouts are rejected.
- Accounts: only SUPER_ADMIN manages Admin accounts; Admin manages Employee CRUD and soft deletion; deleted or suspended accounts cannot use existing access or refresh tokens.
- Delivery zones: only the two approved zones and fees are active; Admin can manage normalized area mappings but cannot create, deactivate, rename, or reprice a zone without a new approved decision.
- Order lifecycle: invalid transitions are rejected and valid transitions create history records.
- Reviews: Provider and Unit reviews are separate and only allowed after completion.

## 8. Delivery & repository quality
- Include `.env.example` with placeholders only.
- Include Docker Compose for PostgreSQL and Redis, with persistent database volume and health checks.
- Include clear setup instructions for Windows/PowerShell as well as general commands where practical.
- Include Postman collection/environment or an equivalent runnable API test artifact.
- Include GitHub Actions CI for install, lint/format check, tests, build, and OpenAPI validation.
- Commit lockfile; do not commit `node_modules`, `.env`, credentials, or generated build output.
- Use focused commits and feature branches; do not push directly to `main` without explicit approval.

## 9. Review gate for every implementation phase
For each phase, Cursor must provide:
1. Scope and requirements being implemented.
2. Files/modules it plans to create or modify.
3. Design decisions and dependencies.
4. Database changes and migration plan, if any.
5. Security/authorization considerations.
6. Tests to be added and commands to run.
7. Risks, assumptions, and unresolved questions.

Then STOP and wait for approval before implementation. After implementation, report:
- Exact files changed.
- Commands executed.
- Test/build/lint results (include failures; do not claim tests passed unless run).
- Manual verification steps and expected results.
- Remaining gaps against this checklist.

## 10. Important rule
Do not invent business rules to make tests pass. If the ERD, Project Flow, User Stories, and OpenAPI disagree or omit a required rule, report the conflict and ask for a decision before implementing the affected behavior.
