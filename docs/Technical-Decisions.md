# Kanz-Tools — Technical & Business Decisions

**Document purpose:** This document records the currently agreed decisions for the Kanz-Tools backend. Treat these decisions as constraints. Do not silently replace them or invent missing business rules.

Approved on 27 November 2026 and written into the sections below: two condition reports plus an explicit insurance decision; payouts created at `QUALITY_CHECKED` and `CLOSED` only after paid confirmations; cart local-storage sync with backend authority; Admin-confirmed bank payouts; no v1 cancellation or extensions; Admin-mapped delivery zones; lowest-price curated allocation; one cash remittance per order; one technician charge at checkout; cursor pagination for every list.

## 1. Product and architecture
- Product: multi-provider equipment/tools rental platform.
- Backend: NestJS **Modular Monolith**. Do not split into microservices.
- Database: PostgreSQL.
- API base path: `/api/v1`.
- Currency: SYP.
- The application is one deployable backend with clearly separated NestJS modules and one PostgreSQL database.
- Use Docker Compose for local PostgreSQL and Redis services so developers do not need native local database installations.

## 2. Accounts, roles, and provider identity
- A person has one User account and may act as a Client and as a Provider.
- Provider is a Provider Profile/capability attached to the User account, not a separate login identity.
- Main access roles: `CLIENT`, `ADMIN`, `EMPLOYEE`.
- Provider capabilities and ownership must be checked independently where applicable; do not invent a separate Provider login role.

## 3. Catalog and provider inventory
- Catalog hierarchy: Category → Product → Product Variant → physical Units.
- Providers select existing Categories when registering their tools/units.
- If a required Category does not exist, the Provider submits a Category suggestion/request; Admin reviews and approves or rejects it.
- Providers do not create Products or Product Variants.
- Physical units belong to Providers and are the rentable inventory records.

## 4. Packages and cart
- Curated Packages are created/managed by Admin.
- Custom Packages are created by Clients.
- A package may contain units from multiple Providers.
- Cart is package-based and supports package lines and their selected unit items.
- Curated package allocation selects the lowest rental price among eligible approved units. Equal prices are broken by the earliest approval time. v1 has no minimum-condition rule.
- The frontend updates cart Local Storage immediately and synchronizes that cart to PostgreSQL through the backend with a debounce. The backend remains authoritative for prices and availability at checkout. Keep the existing cart table structure unless a later inspection shows a necessary change.
- No discounts are part of the agreed scope.
- Package price is the sum of the selected unit rental prices. Preserve price snapshots when a quote/order is created; later catalog price changes must not rewrite historical order prices.

## 5. Delivery workflow
- Company-mediated delivery is mandatory. Direct Provider-to-Client handover is not allowed.
- Each order item requires exactly four logistics tasks:
  1. `PICKUP_FROM_PROVIDER` — Provider to Company.
  2. `DELIVERY_TO_CLIENT` — Company to Client.
  3. `RETURN_PICKUP` — Client to Company.
  4. `RETURN_TO_PROVIDER` — Company to Provider.
- One order-level delivery fee is determined by the Client's delivery zone and covers all four logistics legs.
- Admin manages delivery zones and maps geographic areas to zones. The client selects a saved address; the backend resolves that address to its delivery zone.
- Do not charge four separate delivery fees.

## 6. Checkout payment
- Checkout is one order-level payment covering rental amount, insurance for each physical unit, delivery fee, and technician fee if the Client requested a technician.
- Payment methods: `CASH` and `ONLINE_MOCK`.
- `ONLINE_MOCK` is a simulation only; do not claim or implement a real payment gateway integration.
- A CASH checkout payment remains `PENDING` until the designated Employee assigned to `DELIVERY_TO_CLIENT` records the actual full cash collection.
- That employee records one remittance for the entire checkout amount of the order. Do not record a separate checkout remittance per order item.
- Record the actual collection as a structured financial event/remittance; do not infer payment from an Order status or free-text notes.

## 7. Insurance and return inspection
- Insurance is calculated and collected per physical unit.
- Each rented physical unit has two condition reports:
  1. `PRE_DELIVERY` — condition and photos before the unit leaves the company for the client.
  2. `RETURN` — condition and photos when the client returns the unit.
- The assigned employee compares both reports and records an explicit insurance decision: `GOOD` or `NOT_GOOD`.
- That decision requires a reason, the employee identity, a timestamp, and supporting evidence.
- `UNDER_REVIEW` is not a valid insurance decision. The employee must select `GOOD` or `NOT_GOOD`.
- `conditionGrade` is `EXCELLENT`, `GOOD`, `FAIR`, or `DAMAGED`. The grade must not determine the insurance decision.
- Both reports remain available for audit.
- After the decision, create one insurance settlement per physical unit:
  - `GOOD`: refund the full insurance amount using `CASH` or `ONLINE_MOCK`.
  - `NOT_GOOD`: retain the insurance; `refundMethod` must be null.
- CASH insurance refunds are paid from Company funds, not from the Employee's personal funds.
- Prevent duplicate settlements and refunds using transaction safety and idempotency.
- No separate damage-claim or compensation workflow is in scope.

## 8. Order lifecycle
- Main order lifecycle:
  `PENDING → ASSIGNED → SENT → RECEIVED → IN_RENTAL → RETURNED → QUALITY_CHECKED → CLOSED`.
- `CANCELLED` remains part of the lifecycle vocabulary. Cancellation behavior is excluded from v1; do not implement it.
- `QUALITY_CHECKED` requires both condition reports and an explicit insurance decision for every rented unit. Entering `QUALITY_CHECKED` creates provider payouts as `PENDING`.
- `CLOSED` is allowed only after every required `RETURN_TO_PROVIDER` task is completed and every payout for the order is `PAID` with a valid payment confirmation.
- Enforce allowed transitions in the service/application layer.
- Record every status change in order status history in the same database transaction as the state change.
- Order status is not a substitute for Payment, Insurance, Delivery Task, or Payout status; each has its own lifecycle.

## 9. Provider earnings and commission
- Platform commission is fixed at **15% of rental revenue only**.
- Provider entitlement is **85% of rental revenue**.
- Insurance, delivery, and technician fees are excluded from the commission calculation.
- Do not apply commission to the full checkout total.

## 10. Provider payout
- At `QUALITY_CHECKED`, create provider payouts as `PENDING`.
- Admin approval moves a payout to `APPROVED`. Approval is not payment.
- A payout is not `PAID` merely because it was created, approved, or marked as processing.
- Payout methods: `CASH` and `BANK_TRANSFER`.
- Cash: the employee assigned to `RETURN_TO_PROVIDER` confirms the payout only after the actual cash handover and provider receipt. The employee pays from company funds, not personal funds.
- Bank transfer: Admin verifies the transfer reference and confirms the actual payment. Tool handover and bank-payment confirmation are independent events.
- Store each payout confirmation as a structured record. Create the payout ledger entry only when the payout becomes `PAID`.
- Prevent duplicate payout confirmations and duplicate payout ledger entries.
- `CLOSED` is allowed only after every required `RETURN_TO_PROVIDER` task is completed and every payout for the order is `PAID` with a valid payment confirmation.

## 11. Technician service
- Technician service is optional. The client includes at most one technician request in checkout and provides the appointment window.
- That request is charged once, inside the checkout payment.
- Admin alone assigns an active Technician later. Assignment may remain null until Admin assigns one.
- Do not add a second technician-request path or a second charge.

## 12. Reviews
- Keep Provider Review and Tool/Unit Review as separate review targets.
- Reviews are allowed only after the relevant order is completed/closed.

## 13. Explicit exclusions and unresolved policy
- No discounts.
- No late fees or penalties.
- No damage compensation/claims workflow.
- No direct Provider-to-Client delivery.
- No real online payment gateway; `ONLINE_MOCK` is simulation only.
- Cancellation and extensions are excluded from v1. Do not implement their endpoints or business logic, and do not invent cancellation windows, refund percentages, extension pricing, or automatic refund behavior.

## 14. PostgreSQL and data-integrity requirements
- Use PostgreSQL migrations as the source of schema changes; do not rely on TypeORM `synchronize: true` outside disposable experiments.
- Enforce unit availability against overlapping booking/block periods at database level using a PostgreSQL exclusion constraint where supported (`tstzrange`, GiST, and `btree_gist`).
- Add database constraints for positive amounts, valid date ranges, rating bounds, and valid target combinations for reviews.
- Ledger entries are append-only: do not update or delete historical ledger rows.
- Use database transactions for multi-record financial and order-state changes.
- Use idempotency keys for checkout and financial operations that may be retried.

## 15. API and implementation conventions
- Use DTO validation and a global ValidationPipe with `whitelist: true`, `forbidNonWhitelisted: true`, and `transform: true`.
- Success response envelope: `{ "data": ... }`.
- Error response envelope: `{ "error": { "code": "...", "message": "...", "details": ... } }`.
- Use cursor pagination for every list endpoint. Do not use offset or page pagination.
- Use Bearer Access Tokens for protected APIs.
- Authentication uses phone number and OTP flows; do not add email-based authentication.
- Refresh tokens must be securely stored/hashed and rotated.
- Keep Swagger/OpenAPI synchronized with actual DTOs, routes, permissions, and response shapes.
- Backend authorization must enforce role, resource ownership, and assigned-task restrictions. Frontend hiding is not authorization.

## 16. Background work and events
- Redis is used for cache/background-job infrastructure.
- BullMQ may be used for retryable asynchronous jobs such as notifications and other non-request-critical work.
- EventEmitter2 may be used for in-process domain events inside the modular monolith.
- For critical events that must not be lost after a database commit, use a transactional outbox pattern rather than relying only on an in-memory event emitter.
- Do not introduce RabbitMQ or microservices unless the project owner explicitly changes the architecture decision.

## 17. Rule for missing or conflicting requirements
1. Compare ERD, Project Flow, User Stories, and OpenAPI.
2. Report every conflict with file/section and its implementation impact.
3. Do not silently choose one conflicting source.
4. Ask for approval on unresolved business decisions.
5. Update the relevant requirements/API artifacts before implementation.

## 18. Schema ownership
The initial migration is the source of the physical schema. Business modules do not import each other. Cross-module links are UUID foreign keys defined in that migration.

- Auth: roles, permissions, role links, OTP challenges, refresh tokens.
- Users: users and addresses.
- Employees: employees.
- Categories: categories and category requests.
- Products: products, variants, and their media links.
- Media: uploaded files.
- Providers: provider profiles, pickup location, and bank details.
- Units: physical units, unit media, price history, and price-review requests.
- Packages: curated and custom package definitions.
- Cart: carts, lines, and line items. One active cart per user. At most one technician request per cart.
- Orders: quotes, quote items, orders, lines, items, and order-status history.
- Availability: unit booking blocks and the overlap exclusion constraint.
- Delivery: zones, area-to-zone mapping, company locations, and the four tasks per order item.
- Condition reports: `PRE_DELIVERY` and `RETURN` reports and their photos. Reports do not store the insurance decision.
- Insurance: per-variant insurance amount, the explicit decision, decision evidence, and one settlement per unit.
- Payments: the single checkout payment, the one cash remittance, and idempotency keys.
- Finance: payouts, payout items, payout confirmations, and the append-only ledger.
- Technicians: technician records, the single active fee, and one reservation per order.
- Reviews: provider and tool reviews.
- Notifications: in-app notifications.
- Database: transactional outbox.
- Admin owns no table.

Cancellation and extension tables are not part of v1. Cursor pagination is an API rule and does not add offset columns.

## 19. Schema integrity migration
`1735776000000-schema-integrity.ts` adds the database rules below. It does not replace the initial migration.

- A booking block uses `tstzrange(rental_start, rental_end, '[)')`. Adjacent bookings may meet at the end instant. The GiST exclusion remains the concurrency protection. An order-linked block cannot be deleted or have its unit, link, or interval changed. Unlinked blocks remain allowed. Carts and quotes do not create blocks.
- An order has one delivery address on every line, one zone, and one fee snapshotted from the active zone. Quotes do not store an address.
- Every `DELIVERY_TO_CLIENT` task on an order is assigned to the same employee. That employee records the one cash remittance for the full checkout amount.
- `QUALITY_CHECKED` requires both inspection reports, an evidenced insurance decision, and one `PENDING` payout per provider that includes every unit of that provider.
- A settlement matches the decision and the unit insurance amount. `GOOD` can only be refunded. `NOT_GOOD` can only be retained.
- A payout total equals its items. Each item matches the unit provider, order, and provider amount. `PAID` is reached only from `APPROVED` or `PROCESSING`, and only with a confirmation and exactly one matching `PROVIDER_PAYOUT_PAID` ledger row. A bank confirmation requires the `ADMIN` role.
- `CLOSED` requires every `RETURN_TO_PROVIDER` task to be completed and every provider payout to be paid, confirmed, and complete for its units.
- A requested technician has one reservation whose fee matches the order. No request means a zero fee and no reservation.
