# Phase 6 analysis

## Scope and evidence

Audited branch `integration/asmaa-sana` at `be405ed`, including the existing workspace migration repairs. This stage is a source review. No database or application changes were made.

| Source | Findings used |
|---|---|
| [Project Flow](docs/Project-Flow.md), §§ 4–11, 13–16 | Cart and checkout sequence, fixed delivery zones, one payment, company custody, technician fee, inspection and payout boundaries |
| [Technical Decisions](docs/Technical-Decisions.md), §§ 3–11, 13–20 | Normative pricing, state transitions, permissions, transaction boundaries, schema rules, explicit exclusions and conflict procedure |
| [User Stories](docs/User-Stories.md), US-20–28, technician story, US-39, 45–47, 49–55, 57–59 | Customer checkout/tracking, administration, financial evidence and downstream operations |
| [Backend Evaluation Criteria](docs/Backend-Evaluation-Criteria.md) | Concurrency, transaction rollback, test isolation and lifecycle checks |
| [Current Swagger](docs/Kanz-Tools-Frontend-Swagger-v1.1.yaml), [legacy Swagger](docs/Kanz-Tools-Frontend-Swagger-v1.1-old.yaml), [working API guide](docs/WORKING-API-DOCUMENTATION.md), [API test report](docs/API-ENDPOINT-TEST-REPORT.md), and auth docs | Existing HTTP conventions and documented proposed routes. The current static artifact and the older working API guide predate some registered routes. No README, HANDOFF or standalone ERD surfaced in repository discovery. |
| [Initial schema](src/database/migrations/initial-schema.sql.ts), [integrity rules](src/database/migrations/schema-integrity.sql.ts), migrations through `1830000000000`, CLI and Nest registries | Existing schema, ownership conversion, company task rules, cart unit constraints, and pending compatibility changes |

## Existing functionality

- Cart routes at `/api/v1/cart` and `/api/v1/cart/items` support authenticated client reads and edits. The cart picks a physical unit per item, stores line periods, and computes display estimates. Its private eligibility and availability checks inspect active catalog records, shipment and approval status, unit blocks, self-rental and cart overlaps. The cart currently restricts rentals to eligible provider-owned units. Delivery zone lookup already exists in `DeliveryZonesService.resolveAddress(city, area)`.
- The availability and packages modules currently register entities. Cart has reusable date-based price helpers and reads variant insurance policies. A quote service, allocation contract, curated-package checkout path and transactional booking API are missing on the inspected branch.
- `OrdersModule` registers quote, order, line, item and history entities and exposes `GET /api/v1/owner/earnings`. Customer checkout, customer order list/detail/history, and an operational transition service are missing. Owners see aggregate earnings and payout information under the current privacy policy.
- `POST /api/v1/payments/:paymentId/online-mock/confirm` exists for CLIENT. It checks ownership and matching order total/currency, locks the payment, records server-generated success and a single ledger entry, and replays actor-scoped idempotency results. It has no checkout caller, success writes no per-item insurance collection status, and its path argument has no UUID validation. No live gateway or callback contract exists.
- Finance/payout, delivery-zone, auth and account modules already supply shared services and guards. Payment, order, task, insurance and payout states are independent.

## Schema and lifecycle

- One cart has many lines and unit-backed items. A quote belongs to one cart and user. Quote items snapshot physical unit, variant, owner, rental, insurance and rental-only commission. They reference cart lines with `ON DELETE RESTRICT`. An order has a unique quote reference, one zone and fee, lines with a saved address and rental windows, and physical order items with price and insurance snapshots.
- PostgreSQL enforces half-open `[start,end)` booking blocks and rejects overlapping unit reservations. A new order item requires two task rows in its transaction, `DELIVERY_TO_CLIENT` and `RETURN_PICKUP`. Quotes may select candidate units. PostgreSQL booking blocks are created only at confirmation.
- Payments are one per order. Cash remittances and checkout collection ledger entries have uniqueness protection. History and ledger are append-only. Inspection decisions and settlements use separate per-item records. Technician settings and reservations already have tables.
- The documented happy path is cart and owned address, authoritative quote, confirmation and permanent booking, one payment, assignment and delivery, rental, return and inspection, then closure after payout requirements. Checkout creates `PENDING` and its first history row. Operational transitions, cash collection and inspection evidence come from Phase 7. A preferred technician window is carried into Phase 8.
- Amounts are SYP. A single order-level delivery fee applies. The approved zones are Damascus at 50,000 SYP and Rural Damascus at 25,000 SYP. Commission is 15% of each unit's rental amount. Insurance is per physical unit and settlement depends on the evidenced inspection decision. Moving an order to `RETURNED` alone never authorizes a refund.

## Conflicts and implementation gates

| Evidence | Impact and disposition |
|---|---|
| Prompt omits `IN_RENTAL`. Technical Decisions §8, Project Flow §11 and the schema include it. | The prompt explicitly permits documented transitions. Retain `RECEIVED → IN_RENTAL → RETURNED`. |
| US-22 and legacy checkout Swagger mention mock failure. Technical Decisions §6, Project Flow §6 and the current service establish deterministic HTTP 200 success. | Keep deterministic success. Test failures via invalid state, wrong method and transaction rollback. Approval would be required to add an intentional simulation failure mode. |
| US-28 and legacy Swagger describe cancellation and legacy Swagger lists extensions. Technical Decisions §§8 and 13 exclude cancellation and extensions from v1. | Keep existing enum values for historical data. These routes are outside this phase. |
| Legacy Swagger uses one request-level period and address. The running cart stores dates and address per line. Technical Decisions §19 says quotes do not store an address, but the legacy confirmation accepts only token and method. | Need a coordinated contract for authoritative periods, address identity at confirmation and stale quote detection. A zone alone cannot recover the selected address. |
| Legacy quote items retain a restricted FK to cart lines. `CartService.detachLine` deletes those lines. | Persisting a quote through the existing schema can turn an ordinary cart delete into a foreign-key error. The cart owner must agree on quote invalidation and historical snapshot retention before enabling quote writes. |
| US-20 and Technical Decisions §4 require curated allocation. Running cart requires an explicit physical unit and quantity one. Availability module lacks an allocation service. | Phase 3–5 must supply the allocation and revalidation contract. Phase 6 must not create parallel logic. |
| Quote schema allows null expiry and legacy DTO allows token length 2048 against a 255-character column. No approved quote TTL surfaced. | Agree on the expiry setting and published token constraints. Reject missing expiry for new checkout. |
| Legacy Swagger describes per-item insurance settlement from an employee report, while Technical Decisions §7 and the schema require separate evidence and decision records. | Leave inspection and refunds in Phase 7 and use the explicit evidenced decision. No customer callback, automatic refund or route copied from the old contract. |
| Cart zone lookup is repository-backed outside the checkout transaction. CORS allows Content-Type, Authorization and Accept only. | Agree how quote dependencies observe one transaction, and add narrowly scoped browser header support once checkout contracts are agreed. |
| Technical Decisions §8 requires Admin oversight, but this branch has no approved admin checkout/order route or matching operational order permission contract. | Agree on route and action authorization before exposing operational mutations. Customer-facing order reads remain owner-scoped. |

See the [implementation plan](PHASE_6_IMPLEMENTATION_PLAN.md) and [integration contract](PHASE_6_INTEGRATION_CONTRACT.md) for acceptance checks and ownership.

## Integration blocker review

**Status: proposed resolution, pending approval.** The current schema and approved business decisions remain in effect.

| Existing source | Finding |
|---|---|
| `checkout_quotes` and CheckoutQuoteEntity | Already store customer/cart references, status, token, nullable expiry, zone, SYP totals and optional technician window. No delivery address binding or rental period is stored here. Technical Decisions §19.2 explicitly says quotes do not store an address. A persisted address identity or immutable address snapshot needs an approved amendment. A zone alone cannot distinguish two addresses in that zone. |
| `quote_items` and QuoteItemEntity | Store unit/variant/owner and monetary snapshots, but rely on required `cart_line_id` for line context. The FK uses `ON DELETE RESTRICT`. Even expired or confirmed quote items can block line deletion. A status change alone cannot solve the FK issue. |
| `cart_lines`, `cart_line_items`, and CartService | `detachLine` deletes items and the line. Add, item update, removal and technician update have transactional entry points, but there is no invalidation hook. `activeCart` locks the cart, while `ownedItem` reads it without a write lock. Quote writes and checkout cannot rely on the current mutation paths taking the same lock. Migration 183 requires a concrete unit and quantity one per cart item. |
| `orders`, `order_lines`, `order_items` | Unique order-to-quote link. Order lines store periods, package and address reference, and order items store units and price/insurance snapshots. No order-line FK points to a mutable cart line. Existing order address references remain subject to the separate saved-address policy. |
| AvailabilityModule, PackagesModule, and DeliveryZonesService | Availability and packages register entities. Cart has private eligibility, overlap and display price logic. Existing zone resolution uses injected repositories. No exported transactional checkout cart reader, curated allocation/final price service, exact-candidate revalidation or cart invalidation exists. |

### Recommended schema direction

Persist immutable quote-line snapshots with period, package context and original cart line ID as provenance. Link each quote item to its immutable quote line; allow the live cart-line link to be nullable with `ON DELETE SET NULL`, or remove that redundant link after backfill. Keep the quote-to-order relationship and historical price/unit snapshots. Avoid cascading cart deletion into quote rows. Approval must cover the proposed address binding, retained address fields and access policy, nullable legacy rows and what to do when their original data cannot be recovered. Never backfill missing historical facts from today's cart or address as though they were original.

On a successful checkout-relevant cart write, cancel affected pending quotes in the same transaction. Proposed initial scope is the entire active cart because additions and cart-wide settings can affect totals or selection. Apply on add, remove, selection/quantity where supported, date or address change and technician changes. Preserve historical snapshots and leave confirmed quotes and orders alone. Proposed reuse of existing quote status `CANCELLED` requires agreement on the public stale-quote error and invalidation scope. Editing a saved address outside the cart must be detected at revalidation if the underlying address facts changed.

### Confirmed operating rules

The approved lifecycle retains `IN_RENTAL`. Quote creation makes no booking blocks. The existing deterministic ONLINE_MOCK endpoint retains actor-scoped idempotency, CASH remains pending until the assigned delivery employee records full collection, and the ledger remains append-only. The proposed quote authority and invalidation design do not amend these rules.
