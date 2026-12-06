# Kanz-Tools session handoff

Date: 2026-11-29. This file is a handoff only. It does not change application code, schema, or git history. After this file was written, it is the only uncommitted change. Before it was written, `git status -sb` showed a clean tree.

Workflow that must continue: Review → Analyze → Plan → Approve → Implement → Test → Verify. Do not invent business rules. Technical Decisions are authoritative unless another approved source conflicts. Backend Evaluation Criteria remain mandatory quality requirements. Do not commit or push unless the user explicitly asks. Do not modify `.env` or commit secrets. Do not start Docker or PostgreSQL unless the user asks. Do not apply migrations on this laptop unless the user asks.

This laptop is for building (Node was v24.22.0, npm 11.19.1). Full Postgres and Redis verification was reserved for a second laptop. Do not install global tools or change the machine environment. Parent home git repo `C:/Users/jazae/.git` (origin `https://github.com/Mahmoud-jazaerly/Help-desk.git`) must not be modified. Project git is `C:/Users/jazae/Desktop/kanz_toolz/.git`.

---

## 1. Project architecture and current implementation status

NestJS 11 modular monolith, TypeORM 0.3, PostgreSQL 16, Redis 7, currency SYP, HTTP prefix `/api/v1`.

- `synchronize: false`. Migrations are the schema source. `migrationsRun: false` on the Nest database module.
- Global prefix `api`, URI versioning default `1`.
- ValidationPipe: whitelist, forbidNonWhitelisted, transform.
- Success envelope `{ data }`. Error envelope `{ error: { code, message, details } }`.
- Helmet. ioredis with lazyConnect.
- Health: `GET /api/v1/health` pings Postgres `SELECT 1` and Redis `PING`. Either failure returns 503 in the error envelope.
- Money is PostgreSQL `numeric(12,2)`. Entity money properties are strings. Latitude and longitude `numeric(10,7)` are not money.
- Cross-module foreign keys are uuid columns on entities. Actual FK constraints live in SQL. Business modules were designed not to import each other. `TypeOrmModule.forFeature` is per owner. `autoLoadEntities: true`.
- SQL statement splitter uses `-- @@statement` markers because node-pg does not run multi-statement queries and dollar-quoted functions contain semicolons. Helper: `splitSchemaStatements` in `project/src/database/migrations/initial-schema.sql.ts`.
- PostgreSQL 16 features used: `gen_random_uuid()`, `btrim`, `EXECUTE FUNCTION`. Several integrity triggers are deferred constraint triggers.
- Availability overlap uses `btree_gist` and `EXCLUDE USING gist (unit_id WITH =, blocked_period WITH &&)` on `tstzrange`.
- Ledger and order status history are append-only via triggers. `TRUNCATE` still bypasses those row triggers.
- Idempotency keys exist for checkout and financial retries. Transactional outbox exists (`outbox_events`).

### Registered modules

`AppModule` registers Config, Database, Redis, Health, then the business modules, plus global `APP_GUARD`s: `JwtAuthGuard`, `RolesGuard`, `PermissionsGuard`. `@Public()` marks auth endpoints that skip JWT.

`ProvidersModule` was removed. Provider is no longer a separate table or login role. Owner profile fields live on `users`.

Modules that still have no controllers (entities or skeleton only): cart, packages, availability, condition-reports, insurance, technicians, reviews, notifications, media. Account routes live in the auth controller, not a users controller. The orders module has only the owner earnings controller. There is no order-creation controller.

### Migration order

Registered in both `project/src/database/data-source.ts` and `project/src/database/database.module.ts`:

1. `InitialSchema1735689600000` — `1735689600000-initial-schema.ts`
2. `SchemaIntegrity1735776000000` — `1735776000000-schema-integrity.ts`
3. `Phase2AuthIntegrity1790000000000` — `1790000000000-phase2-auth-integrity.ts`
4. `UnifiedUserOwnership1800000000000` — `1800000000000-unified-user-ownership.ts`
5. `CompanyOperationsAndSecurity1810000000000` — `1810000000000-company-operations-and-security.ts`

Migrations 180 and 181 `down()` throw. They are not safely reversible. Migration 181 runs last and replaces several integrity functions, so its definitions win at runtime after all five migrations.

### What is implemented

- Phase 1 foundation: Nest bootstrap, config validation, health, filters, interceptors, Redis module, empty module folders.
- Phase 2 schema: initial schema (56 tables at the time it was written) plus a separate integrity migration. Initial migration files were left unchanged by the integrity work.
- Teammate schema changes on top: auth seed data, provider table dropped, owner columns, product requests, company-owned units, two-task delivery rule, payout method changes. Not applied to a database on this laptop.
- Auth API: phone and password, OTP for registration and password reset, JWT access and refresh, refresh rotation, logout, account profile, owner details, addresses. WhatsApp OTP via Green API plus an encrypted outbox.
- Catalog and ops endpoints that exist in code: categories and category requests, product requests, units (client and admin, including company units and shipment), employees, super-admin accounts, delivery zone areas, online-mock payment confirm, admin payout approve and confirm, owner earnings dashboard.
- Cursor pagination helper: `project/src/common/pagination/cursor-pagination.ts`.
- Super-admin bootstrap script: `project/src/database/bootstrap-super-admin.ts`, npm script `bootstrap:super-admin`. First super admin is not public signup.

### What is not implemented

Cart sync, packages API, availability booking service, order creation, delivery task execution, condition reports, insurance decisions and settlements, technician assignment, reviews, notifications, FCM. BullMQ, EventEmitter2, and a Firebase/FCM SDK are not dependencies. Redis module still exists.

Docker Compose is Postgres 16 Alpine and Redis 7 Alpine only. There is no app service. Do not start it unless asked.

---

## 2. Completed changes and modified files

### Commit chain (newest first)

Verified with `git log` on 2026-11-29:

| Hash | Author | Date | Message |
| --- | --- | --- | --- |
| `861775c` | Sana-Sarayji | 2026-11-29 | Finished Auth |
| `a3723ce` | Sana-Sarayji | 2026-11-29 | Integerate green-api |
| `a37d910` | Sana-Sarayji | 2026-11-28 | Complete authentication |
| `48ac7e3` | Mahmoud-jazaerly | 2026-11-28 | Add database schema and integrity constraints |
| `9d2c7e7` | Mahmoud-jazaerly | 2026-11-27 | Add the NestJS foundation and empty v1 module skeleton |

Diff `48ac7e3..HEAD` was 92 files, about +11636 / −1181, when last measured. That measurement was not repeated after this handoff file.

### Phase 1 (`9d2c7e7`)

NestJS foundation and 21 empty v1 module skeletons. No business logic.

Notable files: `package.json`, `package-lock.json`, `nest-cli.json`, `tsconfig` files, ESLint config (Jest globals for spec files; lint script `eslint "src/**/*.ts"`), `.gitignore` (`.env`, `node_modules`, `dist`, `coverage`, logs), `.env.example`, `docker-compose.yml`, `src/main.ts`, `src/app.module.ts`, `src/config/env.validation.ts`, health, exception filter, logging and response interceptors, Redis module.

Empty modules created: auth, users, products, categories, providers, units, cart, packages, availability, orders, payments, insurance, delivery, condition-reports, technicians, reviews, notifications, admin, employees, finance, media. Each had a module file plus `controllers/`, `services/`, `dto/` with `.gitkeep`.

Local Docker Postgres user `kanz`, database `kanz_tools`, port 5432. The password in `.env.example` and `docker-compose.yml` is a local Docker password only. CI uses a different password in `.github/workflows/ci.yml`. Do not commit a real `.env`.

An earlier unauthenticated push of the foundation commit to `main` failed with repository not found / API 404. No force-push was used. Later history shows both the foundation commit and the schema commit exist locally, so the repo was updated after that failed push.

### Phase 2 schema (`48ac7e3`)

This commit contains the initial schema and the integrity migration. The agent was told not to commit Phase 2; the commit exists under Mahmoud-jazaerly.

Initial schema file: `src/database/migrations/initial-schema.sql.ts` and class `InitialSchema1735689600000` in `1735689600000-initial-schema.ts`.

Original table ownership:

- auth: `roles`, `permissions`, `user_roles`, `role_permissions`, `otp_challenges`, `refresh_tokens`
- users: `users`, `addresses`
- employees: `employees`
- categories: `categories`, `category_requests`
- products: `products`, `product_variants`, `product_media`, `variant_media`
- media: `media`
- providers: `providers` (later dropped by migration 180)
- units: `units`, `unit_media`, `unit_price_history`, `price_review_requests`
- packages: `packages`, `package_items` (unique package + variant, quantity, no minimum condition, no technician fee on the package)
- cart: `carts`, `cart_lines`, `cart_line_items`. One ACTIVE cart per user. At most one technician-requested line per cart. `cart_line_items.quantity` and nullable `unit_id`. `package_items.quantity` can be greater than 1. `order_items` have a required `unit_id` and no quantity: one order item is one physical unit. Cart and package quantities are not reconciled to the count of order items by a trigger.
- orders: `checkout_quotes`, `quote_items`, `orders`, `order_status_history`, `order_lines`, `order_items`
- availability: `unit_blocks`
- delivery: `delivery_zones`, `delivery_zone_areas` unique on city + area, `company_locations`, `order_tasks` unique on `(order_item_id, task_type)`
- condition reports: `condition_reports` unique on `(order_item_id, stage)`, `condition_report_media`. No insurance decision column on the report.
- insurance: `insurance_policies` unique on variant, `insurance_decisions` unique on order item and unique report FKs, distinct reports check, `decision_reason` required, `insurance_decision_media`, `insurance_settlements` unique on order item and decision. GOOD requires a refund method. NOT_GOOD requires refund method null.
- payments: `payments` unique on order, `cash_remittances` unique on payment and on order task, `idempotency_keys` unique on actor + key
- finance: `payouts` originally unique on `(provider_id, order_id)`, later `(owner_user_id, order_id)`; `payout_items` unique on order item; `payout_confirmations` unique on payout; `ledger_entries`
- technicians: `technicians`, `technician_fee_settings` partial unique one active, `technician_reservations` unique on order
- reviews: rating 1–5, target checks, partial unique indexes
- notifications
- database: `outbox_events`
- admin: no domain table originally. Super-admin account management was added later in code.

Initial enums include user status, approval status (`DRAFT`, `PENDING_REVIEW`, `APPROVED`, `REJECTED`), condition grade, operational status, category request status, package type, cart status, quote status (includes `CANCELLED` meaning a discarded quote), order status including `CANCELLED` as vocabulary only, order item status, four task types, task status, inspection stage `PRE_DELIVERY` or `RETURN`, insurance decision `GOOD` or `NOT_GOOD`, insurance status, payment method `CASH` or `ONLINE_MOCK`, payment status, payout method `CASH` or `BANK_TRANSFER`, payout status `PENDING`, `APPROVED`, `PROCESSING`, `PAID`, `FAILED`, ledger types without an extension type, technician reservation status, address type, OTP purpose `REGISTRATION` or `PASSWORD_RESET`, review target `PROVIDER` or `TOOL` (later renamed). Roles check was `CLIENT`, `ADMIN`, `EMPLOYEE` (later `SUPER_ADMIN` added).

Orders have `cancelled_at` and `cancellation_reason` as unused vocabulary. There is no cancellation workflow. `orders.total` checks rental + insurance + delivery + technician. Order items check `commission_rate = 15.00` and provider amount + platform commission = rental price. Commission is 15% of rental only. Insurance, delivery, and technician fees are excluded from commission.

Initial triggers: `set_updated_at`, append-only ledger and order status history, insurance decision reports match, cash remittance matches delivery, payout confirmation matches method, deferred exactly-four-tasks and exactly-four order-item checks, prevent premature order close. Down SQL is split by `-- @@statement`. It does not drop `btree_gist`. Deleting all tasks of an item in one transaction fails the four-task count. `DROP TABLE` does not fire row triggers.

### Integrity migration (separate file; initial SQL was not edited)

- `src/database/migrations/1735776000000-schema-integrity.ts`
- `src/database/migrations/schema-integrity.sql.ts`
- `src/database/migrations/schema-integrity.spec.ts`
- `src/modules/availability/entities/unit-block.entity.ts` gained unique partial index `unit_blocks_one_per_order_item` on `order_item_id` where not null
- Docs updated at that time: `docs/Technical-Decisions.md` sections 18 and 19, and `docs/Kanz-Tools-ERD-v2.dbml`. The teammate later rewrote Technical Decisions and the ERD. Do not assume section 19 wording survived unchanged.

Indexes added:

- `unit_blocks_one_per_order_item`
- `ledger_one_checkout_collected` on `ledger_entries (payment_id)` where entry type is `CHECKOUT_PAYMENT_COLLECTED` and payment id is not null

Functions replaced in place (down restores original bodies):

- `enforce_exactly_four_tasks` also checks the old order item when `order_item_id` changes. On delete it checks `OLD` only.
- `cash_remittance_matches_delivery`: task must be `DELIVERY_TO_CLIENT`, task order equals payment order, employee is the task assignee, every `DELIVERY_TO_CLIENT` task on that order is assigned to the same employee, method is `CASH`, amount equals payment amount.
- `payout_confirmation_matches_method`: method and amount match the payout. Cash task is `RETURN_TO_PROVIDER`, employee is the assignee, task order and provider match the payout, and the task’s order item is on the payout. Bank transfer confirmer must have role `ADMIN`.
- `prevent_premature_order_close`: incomplete return-to-provider tasks block close. Every payout must be `PAID` and confirmed, have items, and belong to a provider on the order. Every order item must sit on its provider’s paid confirmed payout. Exception texts: `ORDER_CLOSE_BLOCKED: return tasks are incomplete`, `ORDER_CLOSE_BLOCKED: every provider payout must be paid and confirmed`, `ORDER_CLOSE_BLOCKED: every unit must be included in its paid provider payout`. This is one payout per provider per order, not one payout per unit.

New triggers and functions:

- `delivery_tasks_share_employee` plus deferred constraint trigger `order_tasks_one_delivery_employee`. More than one distinct non-null assignee among `DELIVERY_TO_CLIENT` tasks raises `DELIVERY_TASK: all client deliveries for an order use one employee`.
- `freeze_order_item_allocation`: freezes unit, order line, provider, variant, rental dates, prices, commission, provider amount, insurance amount. Message `ORDER_ITEM: allocated unit, rental interval, and amounts are fixed`.
- `order_item_has_matching_block`: after insert, deferred. Exactly one `unit_blocks` row with the same order item, unit, and `blocked_period = tstzrange(rental_start, rental_end, '[)')`. Message `UNIT_BLOCK: the order item needs one half-open booking block for its unit`.
- `protect_order_linked_unit_block`: an order-linked block cannot be deleted or have its unit, link, or period changed. Unlinked blocks can change and be deleted, but an update cannot convert an unlinked block into an order link. Messages `UNIT_BLOCK: an order booking cannot be deleted` and `UNIT_BLOCK: an order booking interval cannot change`.
- `freeze_condition_report_after_decision`: once a decision references a report, stage, order item, grade, and notes cannot change.
- `require_decision_evidence` and `protect_decision_evidence`: at least one evidence row, and the last evidence row cannot be deleted. Message `INSURANCE_DECISION: evidence is required`.
- `insurance_settlement_matches_decision`: order item matches the decision, decision column matches the parent, amount equals `order_items.insurance_amount`.
- `require_inspections_before_quality_check`: transition to `QUALITY_CHECKED` requires every item to have pre-delivery, return, and an insurance decision. Every payout on the order must be `PENDING` and belong to a provider on the order. Every unit must be included in its provider’s pending payout. It does not insert payouts. It does not require a settlement before `QUALITY_CHECKED`.
- `payout_item_matches_order_item`: provider and order match, amount equals provider amount.
- `payout_amount_matches_items`: deferred, checks both old and new payout ids when an item moves. Header must equal the sum of items and the payout must have at least one item, unless the payout row is deleted in the same transaction. Message `PAYOUT_AMOUNT: payout amount must equal the sum of its items`.
- `freeze_confirmed_payout`: after a confirmation exists, amount, method, provider, order, and currency cannot change. Status can still change.
- `protect_confirmed_payout_items` and `protect_payout_confirmation`: confirmation rows cannot be changed or deleted. Message `PAYOUT_CONFIRMATION: a confirmation cannot be changed or deleted`.
- `payout_paid_requires_confirmation_and_ledger`: `PAID` only from `APPROVED` or `PROCESSING`. Insert-as-paid fails. Requires a confirmation and exactly one provider-payout-paid ledger row with the same amount.
- `payment_matches_order_total`: amount, method, order, user, and currency cannot change on update. Amount must equal `orders.total_amount`.
- `payment_paid_requires_collection`: cash cannot be `PAID` without a remittance. Online mock cannot have a remittance. Exactly one checkout-collected ledger row with a matching amount.
- `protect_cash_remittance`: remittance rows cannot be updated or deleted.
- `ledger_entry_matches_financial_event`: payout-paid ledger requires payout status `PAID` and the same amount. Checkout-collected requires payment `PAID` and the same amount. Insurance refunded only for `GOOD`. Insurance retained only for `NOT_GOOD`. Amounts must match the settlement.
- Technician match: if `technician_requested`, exactly one reservation and the fee equals `orders.technician_fee`. If not, zero reservations and fee 0. Reservation terms other than `technician_id` are frozen. `technician_id` may be filled later.
- `freeze_order_snapshot`: freezes user, quote, rental total, insurance total, delivery zone, delivery fee, technician flag and fee, total, and currency. Status and cancellation columns can still change.
- One delivery address: exactly one distinct `delivery_address_id` across lines. City and area must exist in `delivery_zone_areas` for the order’s zone (exact text, case-sensitive). Fee versus the active zone fee is checked only on the orders insert trigger, so later zone fee edits do not rewrite existing orders. Messages start with `DELIVERY_ZONE:`.
- `freeze_order_line_address`: order id and delivery address are fixed.

Known plpgsql rules already applied in that file: do not reference `OLD` on insert or `NEW` on delete. `delivery_tasks_share_employee` and `payout_amount_matches_items` branch on `TG_OP`. The `FOREACH` loop variable is `checked`, not the array variable. Paid checks rely on PL/pgSQL `AND`/`OR` short-circuit.

Down migration drops the new triggers and the two new indexes first, restores the four original function bodies, then drops the new functions. It does not drop the four replaced function names.

### Teammate commits (`a37d910`, `a3723ce`, `861775c`)

These were pulled or otherwise present locally. They were not written in this session. Some of them intentionally supersede earlier schema decisions. Some conflict with the latest user-stated team agreements. Do not revert them silently.

Migration 179 (`Phase2AuthIntegrity1790000000000`):

- Seeds roles `CLIENT`, `ADMIN`, `EMPLOYEE` and permissions: `account.read`, `account.update`, `provider.activate`, `address.manage`, `employee.task.read`, `employee.task.update`, `admin.users.manage`, `admin.roles.manage`.
- `CLIENT` gets account, provider.activate, and address.manage. `EMPLOYEE` gets task read and update. `ADMIN` is granted every permission row.
- Indexes `otp_challenges_active_lookup_idx` and `refresh_tokens_family_idx`.
- Down only drops those two indexes. It does not delete seeded roles.

Migration 180 (`UnifiedUserOwnership1800000000000`):

- Copies provider profile fields onto `users` (`business_name`, description, city, area, street, bank fields, `owner_verified`) and drops `providers`.
- `units.provider_id` becomes `owner_user_id`. The alter drops NOT NULL. Company-owned units later require owner null.
- Moves `provider_id` to `owner_user_id` on quote items, order items, payouts, ledger entries, and reviews. Renames `provider_amount` to `owner_amount`. Renames `provider_payment_received_at` to `owner_payment_received_at`.
- Unique payouts on `(owner_user_id, order_id)`.
- Renames enum labels: `PROVIDER` to `OWNER`, `PICKUP_FROM_PROVIDER` to `PICKUP_FROM_OWNER`, `RETURN_TO_PROVIDER` to `RETURN_TO_OWNER`, `PROVIDER_EARNING` to `OWNER_EARNING`, `PROVIDER_PAYOUT_PAID` to `OWNER_PAYOUT_PAID`.
- Review checks and unique index `reviews_one_owner_per_order`.
- Roles check adds `SUPER_ADMIN`.
- `refresh_tokens` gains `access_jti`, `access_expires_at`, `access_revoked_at`, unique `access_jti`, and an index on user access expiry.
- `outbox_events` gains `attempts`, `next_attempt_at`, `locked_until`, `failed_at`, a non-negative attempts check, and a due index.
- Creates `product_requests` (requester, reviewer, category, name, description, brand, safety instructions, variant name, specifications jsonb, status `PENDING`/`APPROVED`/`REJECTED`, rejection reason, approved product and variant ids, reviewed_at). Approval pair check. Indexes for owner cursor and pending queue.
- Replaces integrity functions by string-replacing `schemaIntegritySql` (`provider_id` to `owner_user_id`, `provider_amount` to `owner_amount`, `PROVIDER` to `OWNER`, `provider` to `owner`), drops existing integrity triggers by name, and re-executes non-index statements. This replay skips `CREATE INDEX`. Future edits to the integrity SQL that contain the substring `provider` will be rewritten when 180 runs.
- Adds `prevent_owner_self_rental` on quote items and order items.
- `down()` throws. `moveOwnerColumn` interpolates internal table names and drops `${table}_provider_id_fkey`.
- Not verified on live PostgreSQL.

Migration 181 (`CompanyOperationsAndSecurity1810000000000`):

- Re-asserts `SUPER_ADMIN` and permission `super_admin.admins.manage`.
- Assigns `CLIENT` to users with no roles.
- Soft delete columns: `users.deleted_at`, `employees.deleted_at`.
- Units: `ownership_type` `COMPANY_OWNED` or `PROVIDER_OWNED` (default provider-owned). `shipment_status` `NOT_APPROVED`, `PENDING_SHIPMENT`, `IN_TRANSIT`, `RECEIVED` (default not approved). Company received and shipment update columns. Checks: company-owned means owner is null; provider-owned means owner is not null; received means `company_received_at` is not null, otherwise that timestamp is null. Backfills shipment status from approval status.
- Adds payout method `ONLINE_MOCK`.
- Triggers prevent new `BANK_TRANSFER` payouts and confirmations. Message says bank transfer is retained for historical payouts only.
- Replaces cash confirmation so cash requires `employee_id` null, `order_task_id` null, `payment_reference` null, and `owner_payment_received_at` not null.
- Online-mock confirmation: employee, task, and owner receipt timestamp null; payment reference required.
- Replaces payout confirmation matching so cash, online mock, and bank transfer all require the confirmer to have role `ADMIN`. Cash and online mock require the payout owner.
- `prevent_obsolete_rental_task_types`: new inserts and task type changes may only be `DELIVERY_TO_CLIENT` or `RETURN_PICKUP`.
- Replaces the four-task functions: if any task is pickup-from-owner or return-to-owner, count must be 4; otherwise count must be 2. Message `ORDER_ITEM_TASKS: two new-flow tasks or four historical tasks are required`.
- Replaces premature-close: return task type is `RETURN_TO_OWNER` if historical tasks exist, otherwise `RETURN_PICKUP`. Payout checks use `owner_user_id`. Company-owned items (`owner_user_id` null) are excluded from the owner-payout close check.
- Seeds delivery zones: Damascus fee 50000 and Rural Damascus fee 25000 (SYP numeric; zones have no currency column). Unique index on normalized `LOWER(BTRIM(city)), LOWER(BTRIM(area))`.
- `down()` throws.

After all five migrations, new orders cannot insert pickup-from-owner or return-to-owner tasks. The integrity migration’s four-task rule and cash-employee confirmation are overwritten. 181 wins.

### Auth and catalog code added by the teammate

Auth:

- `src/modules/auth/controllers/auth.controller.ts`: public register (202), verify OTP, resend OTP, login, forgot password, forgot-password verify OTP, reset password, refresh token. Authenticated logout. `AccountController` at `/account`: me, patch me (full name only), owner details get and patch, address CRUD with `ResourceOwnershipGuard` on update and delete.
- `src/modules/auth/services/auth.service.ts`: bcrypt cost 12. Login compares a dummy hash to reduce timing leak. OTP and reset tokens stored as SHA-256. Refresh token is 48 random bytes, base64url, stored as SHA-256 hex via `hashSecret`. Family rotation. Reuse of a revoked token revokes the family. Access JTI stored on refresh tokens. Logout revokes the family.
- `auth.strategy.ts`, `auth.guards.ts`, `auth.decorators.ts`, `current-user.decorator.ts`, `dto/auth.dto.ts`, `dto/account.dto.ts`, `interfaces.ts`, `otp-outbox.service.ts`, `whatsapp-otp.sender.ts`.
- Tests: `auth.service.spec.ts`, `auth-guards.spec.ts`, `jwt-security.spec.ts`, `auth.e2e.spec.ts`, `auth.database.e2e.spec.ts`. The database e2e creates a real database `kanz_auth_e2e_${pid}_${Date.now()}` and runs all five migrations. It was not executed in the last test run.

Catalog and operations:

- `categories.controller.ts`: list categories, create and read category requests, admin review.
- `products.controller.ts`: list, own requests, create request, get product, admin review. Entity `src/modules/products/entities/product-request.entity.ts`.
- `units.controller.ts` is `@Roles('CLIENT')`: list available, mine, create, get, update, retire, price-review request. `AdminUnitsController` at `admin`: pending units, review listing, create company unit, shipment in transit, receive, list and review price requests. Create sets rental price from the owner input. Admin price review, when approved, copies the owner’s requested price onto the unit and writes `unit_price_history`. Admin does not type an arbitrary price.
- `employees.controller.ts` and `employees.service.ts`: admin CRUD, status, soft delete.
- `admin-accounts.controller.ts` path `super-admin/admins`, plus service and DTO.
- `delivery-zones.controller.ts`: admin list zones, add area, delete area.
- `payments.controller.ts`: `POST :paymentId/online-mock/confirm` only. No checkout payment creation service was found.
- `finance.controller.ts` path `admin/payouts`: list, approve, confirm. Approve sets `APPROVED` only from `PENDING` and rejects `BANK_TRANSFER` as legacy read-only. Confirm requires an `Idempotency-Key` header. From `APPROVED` it sets `PROCESSING`, saves a confirmation with employee and task null, cash sets owner receipt time, online mock sets a `MOCK-PAYOUT-${uuid}` reference, then sets `PAID` and inserts an `OWNER_PAYOUT_PAID` ledger row. `finance.service.spec.ts` exists.
- Orders: `owner-dashboard.controller.ts` `GET owner/earnings` and `owner-dashboard.service.ts` only.
- `providers.entity.ts` and `providers.controller.ts` deleted. Providers module removed from `AppModule`.
- `users` entity extended with owner fields. Employees, finance, orders, units, categories, and reviews entities patched for renamed columns.
- `src/database/enums.ts` patched for the renamed enums.
- `src/database/entities/outbox-event.entity.ts` patched for retry and lock columns.
- `.github/workflows/ci.yml`: on push and pull request, Postgres 16 and Redis 7 services, Node 22, `npm ci`, lint, test `--runInBand`, e2e, build, `migration:run:test`, `swagger:validate`. CI database password is separate from the local Docker password. `OTP_DELIVERY_MODE=mock` is in the CI env. Not verified that current env validation still accepts `OTP_DELIVERY_MODE`.
- Docs added or heavily edited: `docs/AUTH-API-REFERENCE.md`, `docs/GREEN-API-OTP-SETUP.md`, `docs/Kanz-Tools-Auth.postman_collection.json`, Backend Evaluation Criteria, Project Flow, User Stories, Technical Decisions, ERD, and the root Swagger YAML. Current Technical Decisions include `SUPER_ADMIN`, no per-order pickup-from-provider or return-to-provider, and bank transfer retained for historical records only. Exact line numbers were not re-read for this handoff file.
- Health controller and `main.ts` were touched (Swagger and throttling were the likely reasons). Not re-read after the concise report.

New dependencies versus the foundation: `@nestjs/jwt`, `@nestjs/passport`, `@nestjs/swagger`, `@nestjs/throttler`, `bcrypt`, `passport`, `passport-jwt`. Dev: `@types/bcrypt`, `@types/passport-jwt`, `@types/pg`, `@types/supertest`, `supertest`, `yaml`. Not present: BullMQ, EventEmitter2, firebase-admin.

npm scripts: `build`, `start`, `start:dev`, `start:prod`, `lint`, `test`, `test:e2e`, `swagger:validate`, `migration:run` (uses `--env-file=.env` and `dist/database/data-source.js`), `migration:run:test`, `migration:revert`, `bootstrap:super-admin`.

### Environment notes

`.env.example` contains the local Docker password, placeholder JWT secrets, Green API id and token placeholders, an OTP outbox encryption key of 64 zeros, and empty bootstrap super-admin fields. Those are placeholders. Do not treat the local Docker password as a production secret, and do not commit a filled `.env`. OTP outbox encryption key is required when that path is used. Bootstrap env names: `BOOTSTRAP_SUPER_ADMIN_FULL_NAME`, `BOOTSTRAP_SUPER_ADMIN_PHONE`, `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.

---

## 3. Important business rules and decisions

Two layers exist. The first is what the schema was built to enforce. The second is the later team list the user said supersedes earlier rules where they conflict. Migration 181 and the current Technical Decisions document disagree with parts of that later list. Do not silently pick a winner.

### Rules the original schema and integrity migration implement

1. Two condition reports per physical unit: `PRE_DELIVERY` and `RETURN`. Insurance decision is a separate record: `GOOD` or `NOT_GOOD`, mandatory reason, employee, timestamp, and evidence. No `UNDER_REVIEW`. Grade must not determine the decision. Both reports remain for audit. `GOOD` refunds full insurance via `CASH` or `ONLINE_MOCK`. `NOT_GOOD` retains it and refund method is null. Duplicate settlements and refunds are prevented. No damage claims.
2. Payouts are created `PENDING` at `QUALITY_CHECKED` by application code. The schema checks that they exist and are pending at that transition. It does not insert them. Admin approval is not payment. Lifecycle is `PENDING` to `APPROVED` to `PAID`, with optional `PROCESSING` and `FAILED` as non-paid. Cash confirmation was the assigned return-to-provider employee after actual cash handover, from company funds. Bank confirmation was an admin verifying a transfer reference. A ledger entry exists only when `PAID`. Duplicate confirmations and ledger entries are prevented.
3. `CLOSED` only after every required return task is completed and every unit is on a paid, confirmed payout. One payout per provider per order, not one payout row per unit.
4. Exactly four delivery tasks per order item: `PICKUP_FROM_PROVIDER`, `DELIVERY_TO_CLIENT`, `RETURN_PICKUP`, `RETURN_TO_PROVIDER`. Company-mediated only. One order-level delivery fee. Direct provider-to-client handover is not allowed.
5. One cash remittance per order for the full checkout amount, recorded by the employee assigned to every `DELIVERY_TO_CLIENT` task of that order. Payment stays `PENDING` until that remittance. Methods: `CASH` and `ONLINE_MOCK` only.
6. At most one technician request, included in checkout and charged once. Admin assigns later. Technician id may be null. No second request path and no second charge.
7. Admin manages delivery zones and maps city + area to zones. The client selects a saved address. The backend resolves the zone. Do not store zone id on the address as the source of truth.
8. Original allocation rule: curated allocation picks the lowest eligible approved unit rental price, tie-break earliest approval (`reviewed_at`). No minimum-condition rule in v1. Package price is the sum of unit rental prices. Snapshots on quote and order. This allocation rule was later contradicted. See the newer client-selection rule below.
9. Cancellation and extensions are excluded from v1. Do not create extension tables, extension payments, or extension ledger types. `CANCELLED` remains in the order status enum as vocabulary only. No discounts, late fees, penalties, damage compensation, or a real payment gateway.
10. Cursor pagination is an API rule, not a table. Indexes support cursor lists of the form `(user_id, created_at DESC, id)`.
11. Cart: frontend local storage plus debounced sync to PostgreSQL. Backend is authoritative for prices and availability at checkout. Keep `carts`, `cart_lines`, and `cart_line_items`.
12. Roles in the original schema: `CLIENT`, `ADMIN`, `EMPLOYEE` only. Provider is a profile, not a login role. Original auth was phone plus OTP only, with hashed rotated refresh tokens, and no email login. Currency is SYP only.

### Five decisions approved with the integrity migration

1. Booking intervals are half-open `[start, end)`. Adjacent bookings are allowed.
2. Order-linked `unit_blocks` cannot be deleted or shortened in v1. Unlinked blocks remain mutable. In v1 do not release a booking early because the item was returned early. Keep the originally booked interval.
3. A package or order may contain tools from multiple providers. The customer has exactly one delivery address for the entire order. The backend resolves that address to one delivery zone and one delivery fee.
4. Do not add an address column to quotes. Validate and snapshot address and zone when creating the order.
5. All `DELIVERY_TO_CLIENT` tasks of one order are assigned to the same employee, who confirms the full checkout cash collection.

Availability design: when a physical unit is allocated to an order item, create its `unit_blocks` reservation in the same PostgreSQL transaction. Do not create blocks for carts or quotes. The deferred trigger rejects commit if the matching half-open block is missing. The GiST exclusion constraint is the concurrency backstop. The whole transaction rolls back on failure. Do not rely on Redis for correctness. Overlapping quotes are possible until the first order commits. Cancellation does not exist, so blocks are not released on cancel.

### Later team agreements the user said are current requirements

Treat these as the newer stated requirements. Differences from the older schema are not automatically bugs. Conflicts with migration 181 still have to be confirmed before building orders.

- Auth uses phone and password, with OTP where required. JWT access and refresh. Refresh tokens are hashed and rotated. Roles: `CLIENT`, `ADMIN`, `EMPLOYEE`. Provider is a capability or profile, not a separate role.
- Providers activate their profile and manage their own tools. They select an existing approved category, or submit a category request. Admin reviews category requests and prepares catalog structure after approval. Providers link tools to existing approved product variants. Physical units are reviewed and approved before rental. Providers control rental prices. Admin must not arbitrarily change them. The implemented price-review path copies the owner’s requested price when admin approves it.
- Admin-curated packages and client-created custom packages. Packages can contain tools from multiple providers. Different packages in the same cart can have different rental periods. Clients select the actual physical unit. The system must not automatically replace a selected unit with another. If the selected unit becomes unavailable before checkout, return a conflict and let the client choose another unit. Clients may continue with available package items and remove unavailable items from their cart package copy without modifying the original curated package. Cart is local state plus debounced backend sync plus persistent account storage. This replaces the earlier lowest-price auto-allocation rule.
- Company-mediated delivery is mandatory. Direct handover is not allowed. The operational flow named in this agreement is Provider → Company → Client → Company → Provider. Order status transitions follow the agreed workflow and write status history. An order closes only after all required operational and financial steps are completed.
- Condition reports remain `PRE_DELIVERY` and `RETURN`. Grade and insurance decision stay separate. `GOOD` is a full insurance refund. `NOT_GOOD` retains insurance, with reason and evidence. No extra admin approval on each insurance decision. Settlements are recorded in insurance settlement records.
- Technician reservations are optional. Technician fees are separate from delivery fees and platform commission. Admin assigns an available technician.
- Admin can approve or fail a provider payout. Approval is not payment. The actual payout can be `CASH` or `BANK_TRANSFER`. The assigned employee records the actual payout and confirms provider receipt. `PAID` only after required confirmations and validations. Ledger is append-only. Currency SYP. No discounts, late fees, or penalties.
- Reviews only after the order is `CLOSED`. Provider reviews and individual rented-tool reviews are separate. Duplicate reviews for the same target within an order are rejected. Users can list notifications and mark them read. Web push uses Firebase Cloud Messaging.

### Conflict that must not be resolved by assumption

The user’s later agreement requires the four-leg Provider → Company → Client → Company → Provider flow, and payouts of `CASH` or `BANK_TRANSFER` confirmed by the assigned employee.

Migration 181 and the current Technical Decisions document say there is no per-order pickup-from-provider or return-to-provider. Equipment stays in company custody. New tasks are only `DELIVERY_TO_CLIENT` and `RETURN_PICKUP`. `BANK_TRANSFER` is historical only. New payouts are `CASH` or `ONLINE_MOCK`, confirmed by an admin, with `employee_id` and `order_task_id` null.

Both sources were described as team decisions. Do not build orders on migration 181 until the team says which source wins.

Other items that were raised and not answered after the teammate commits:

- Whether `SUPER_ADMIN` is an accepted fourth role.
- Whether company-owned units and the shipment-to-company workflow are in scope.
- Client-selected units are the newer stated requirement and should be treated as replacing auto-allocation unless the team says otherwise.

---

## 4. Current Git branch and uncommitted changes

Verified immediately before this file was written:

- Branch: `asmaa`
- HEAD: `861775c86c9e29b94b85fc9dbaccf00f4d284e1b` (short `861775c`), message `Finished Auth`, author Sana-Sarayji, 2026-11-29
- `git status -sb` showed `## asmaa` with no modified files. No upstream tracking branch was shown.
- Remote `origin`: `https://github.com/asmaajaz-alt/kanz_toolz.git`
- Do not assume `origin/asmaa` matches this commit. Check `git status -sb` and `git rev-parse @{u}` before any push.
- Do not force-push.
- The earlier push of the foundation commit to `main` failed with repository not found. Credentials or private-repo visibility were the likely cause. That failure was not retested.

After `HANDOFF.md` is saved, it is an uncommitted file. Do not commit it unless the user asks.

---

## 5. Tests executed and their results

### Green result for the agent’s own schema work, before the teammate commits

This does not describe the current tree.

- `npm run lint`: passed
- Jest: 5 suites, 13 tests passed (initial schema spec, integrity spec, and the earlier foundation specs)
- `nest build`: exit 0
- Migrations were not applied. Docker and PostgreSQL were not started.
- The exception-filter test logs a 500 that includes the words “password hash leaked”. That string is the assertion path, not a test failure.

### Latest test run on the current tree

Command, from `c:\Users\jazae\Desktop\kanz_toolz`:

`npx jest --testPathIgnorePatterns=database.e2e --passWithNoTests`

Exit code 1.

- Suites: 4 failed, 7 passed, 11 total
- Tests: 23 passed
- The 4 failures were compile errors, not assertion failures
- `auth.database.e2e.spec.ts` was intentionally not run. It creates a real Postgres database.
- Lint and build were not re-run after the teammate commits.
- `swagger:validate` was not run.
- `npm install` was not run after the teammate commits. `node_modules` on this laptop is the older install. `package.json` lists JWT, Passport, bcrypt, and supertest, but those modules were missing at compile time.

Compile failures:

- `auth.e2e.spec.ts`: cannot find module `supertest`. Implicit any on `body`.
- `auth.service.spec.ts`: cannot find `@nestjs/jwt` and `bcrypt`. Also `TS2322` at `auth.service.ts` line 564: `return AuthService.dummyHash` when `dummyHash` is `string | null`.
- `jwt-security.spec.ts`: cannot find `@nestjs/jwt`.
- `auth-guards.spec.ts`: cannot find `@nestjs/passport`. `TS4112` on `override canActivate` (about line 25) and `override handleRequest` (about line 32), because `JwtAuthGuard` did not appear to extend a class while Passport types were missing.

The missing-module errors should be rechecked after `npm install`. The `dummyHash` `TS2322` does not depend on those missing modules. The `override` errors may disappear once `@nestjs/passport` is installed. Do not “fix” them before that recheck.

Earlier environment fixes that are already in the foundation: `EnvironmentVariables` uses definite assignment (`!`). `env.validation.ts` and `main.ts` import `reflect-metadata`. ESLint knows Jest globals for spec files. The first `npm install` in the session was killed. A later install succeeded with 679 packages. `@parcel/watcher` install script was not approved. `nest build` still succeeded. If `start:dev` cannot watch on another machine, approve `@parcel/watcher`.

---

## 6. Remaining tasks and known bugs

Do not start these until the user approves, and do not start order or cart work until the delivery and payout conflict is decided.

Missing product services:

- Cart sync and persistent account cart
- Packages API, including client custom packages that do not rewrite curated packages
- Availability booking inside the order transaction, not on carts or quotes
- Order creation and the status machine (ordinary transitions are service-layer; `QUALITY_CHECKED` and `CLOSED` also have schema guards)
- Delivery task assignment and completion
- Condition reports, insurance decisions, evidence, and settlements
- Technician assignment
- Reviews after close
- Notifications and FCM web push

Known defects and hazards:

- `auth.service.ts` around line 564: returning `AuthService.dummyHash` when its type is `string | null` fails `TS2322`. This survived as a real type error, separate from missing packages.
- Local `node_modules` is stale relative to `package.json`. Auth tests cannot compile until `npm install`.
- Migration 180’s text replace of integrity SQL is fragile. Any future integrity SQL containing `provider` will be rewritten. The replay skips `CREATE INDEX`.
- Migrations 180 and 181 cannot be reverted by `down()`.
- Applying 180 and 181 changes runtime behavior of task counts, payout confirmation, and bank transfer. They have not been executed on PostgreSQL from this laptop.
- Cart and package quantity is not reconciled to the number of order items. One order item is one physical unit. That gap was documented, not closed with a quantity-sum trigger.
- `TRUNCATE` bypasses append-only row triggers.
- Quotes can overlap on the same unit until the first order commits. The loser is aborted by the GiST exclusion.
- Zone matching is exact and case-sensitive on city and area text.
- The four-task deferred trigger and the two-task replacement cannot both be the runtime definition. 181 replaces the functions.
- GitHub remote sync of branch `asmaa` was not verified.
- `ProvidersModule` is gone. Do not recreate a provider login role unless the team reverses the owner-on-user model.

Second-laptop checklist, only when the user asks to run the database:

1. Install dependencies with `npm install` so JWT, Passport, bcrypt, and supertest match `package.json`.
2. Create `.env` locally from `.env.example`. Do not commit it.
3. Start Postgres 16 and Redis 7. Docker Compose in this repo can do that. Do not start them on this laptop unless asked.
4. Run `npm run migration:run` only with an explicit request. Expect five migrations. 180 and 181 are not safely reversible.
5. Do not claim migrations ran unless the command actually succeeded.
6. Then run lint, unit tests, build, and, if a database is available, the database e2e. The database e2e creates its own database.
7. Remember CI uses Node 22, its own database password, and `OTP_DELIVERY_MODE=mock`.

---

## 7. Pending decisions and unresolved issues

Ask the team. Do not assume.

1. Delivery flow. Four legs (pickup from provider, delivery to client, return pickup, return to provider) with employee-confirmed cash or bank transfer, versus migration 181’s two new tasks (`DELIVERY_TO_CLIENT` and `RETURN_PICKUP`), company custody, and admin-confirmed `CASH` or `ONLINE_MOCK` with bank transfer banned for new rows. This blocks order implementation.
2. Whether `SUPER_ADMIN` stays as a fourth role, with `super-admin/admins` and `bootstrap:super-admin`.
3. Whether company-owned units (`ownership_type`, shipment to the company, null owner) stay in v1. Close logic skips owner payouts for those units.
4. Client-selected units replace lowest-price auto-allocation unless the team explicitly restores auto-allocation. The later agreement says the system must not replace a selected unit.
5. Whether the seeded Damascus fee 50000 and Rural Damascus fee 25000 are approved prices or placeholders.
6. Whether `OTP_DELIVERY_MODE` is still a valid env key after the teammate’s env validation changes. Not verified.
7. Whether current docs (Technical Decisions, ERD, Project Flow, User Stories, Swagger, Evaluation Criteria) agree with the later team list. They were edited in `861775c` and were not fully re-audited. Technical Decisions as last read match migration 181, not the four-leg employee-confirmed bank-transfer agreement.
8. Remote tracking for `asmaa` is unset or at least was not shown. Do not push until the user asks and the remote history has been checked. If histories diverge, stop. Do not force-push.

---

## 8. Exact next steps

Stop point of the last engineering report: after the delivery-flow decision, implement cart and checkout next, then orders and delivery tasks. Leave insurance, payouts, reviews, and FCM until an order can be created and closed.

Do this in order:

1. Get an explicit team answer on the delivery-flow and payout-confirmation conflict. Do not implement orders, tasks, or payout confirmation until that answer exists. Do not edit migration 181 or the integrity SQL until that answer is approved.
2. Confirm, in the same decision, `SUPER_ADMIN`, company-owned units, and that clients select units with no automatic replacement.
3. On a machine where install is allowed, run `npm install` in `c:\Users\jazae\Desktop\kanz_toolz`.
4. Re-run the auth compile. Fix `auth.service.ts` line 564 if `dummyHash` is still `string | null` assigned to `string`. Recheck `auth.guards.ts` `override` errors only after Passport types are installed.
5. Run `npm run lint`, `npm test`, and `npm run build`. Report actual results. Do not describe the pre-teammate 13-test run as the current result.
6. Leave `auth.database.e2e` and `migration:run` until PostgreSQL is intentionally available. Do not start Docker on this laptop unless asked.
7. After the flow decision is approved, plan cart sync and checkout first: client-selected units, conflict if the unit is gone, one address and one zone and one fee at order creation, no address on quotes, booking block in the same transaction as the order item, half-open interval, no blocks on carts or quotes. Then orders and delivery tasks using whichever task model the team confirmed.
8. Do not commit or push this handoff, or any later fix, unless the user asks.

### Package scripts reference

- `npm run lint`
- `npm test`
- `npm run test:e2e`
- `npm run build`
- `npm run swagger:validate`
- `npm run migration:run` requires `.env` and a built data source
- `npm run migration:run:test`
- `npm run bootstrap:super-admin`

### Files a new chat should open first

- `src/database/data-source.ts` and `src/database/database.module.ts` for migration registration
- `src/database/migrations/1810000000000-company-operations-and-security.ts` for the conflicting runtime rules
- `src/database/migrations/schema-integrity.sql.ts` for the earlier approved invariants
- `src/modules/auth/services/auth.service.ts` around the dummy-hash return
- `docs/Technical-Decisions.md` for the committed written rules
- `package.json` for dependencies that may be missing from `node_modules`
