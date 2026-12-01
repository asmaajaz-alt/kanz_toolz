# Kanz Tools Phase 6 and 7 implementation audit

## Executive summary

The ordinary non-technician workflow is verified from a persisted test order through assignment, handover, per-unit return inspection, company custody, mixed insurance outcomes and an authorized RETURNED transition. Checkout and booking still have no production entry point. Evidence uploads, technician-dependent dispatch, failed-delivery handling, quality check and closure remain open. The [API reference](PHASE_6_AND_7_API_REFERENCE.md) inventories 22 registered operations, comprising 17 core routes and five supporting payment, earnings and zone routes. It also lists adjacent Finance dependencies separately.

The audit covers the current working tree on `feature/phase-7b-delivery-workflow` based on `f2f5263`. Several Phase 7 files and migrations remain uncommitted. No commits, merges or resets were made.

| Phase | Status | Implemented | Remaining work and blockers |
|---|---|---|---|
| 6 | Customer reads verified. Integrated checkout blocked. | CLIENT list/detail, stored order and unit price snapshots, owner-scoped cursor reads, payment, history and return/settlement progress. | Quote issuance, booking and transactional order creation depend on Phase 5 selection, pricing, exact allocation and invalidation. Quote address retention and cart-line FK strategy require approval. |
| 7A | Task foundation implemented. Real task initialization blocked upstream. | Order-item task model, employee and Admin task reads, scoped authorization, assignment evidence, warehouse and saved-address relationships, zone administration. | Checkout must create the initial outbound and return tasks and booking blocks in the same transaction. No public task-creation endpoint exists. |
| 7B | Partially completed | One outbound employee per order, non-technician dispatch, successful handover and atomic CASH collection. | Trusted Phase 8 technician completion and approved failed/refused-delivery contract are missing. |
| 7C | Employee-operated scope verified | Admin return assignment, per-unit pickup, explicit missing evidence, company arrival and custody, individual task completion. | Missing-unit recovery is outside scope. A production rental journey still needs checkout. |
| 7D | Partially completed | Immutable PRE_DELIVERY report, atomic RETURN inspection and explicit independent insurance decision at pickup, scoped reads with existing attachment metadata. | Trusted private upload and storage verification unavailable. |
| 7E | Confirmed stored-method settlement scope verified | Per-unit full mock refund, attested CASH refund, retention, atomic ledger and history, idempotent replay, customer-visible status. | Production-flow acceptance remains open. CASH evidence is employee attestation under the approved policy. |
| 7F | Partially completed | Admin-only RECEIVED → RETURNED after all verified returns. | QUALITY_CHECKED and CLOSED are blocked by missing quality evidence and payout integration policy. |

## Phase findings

### Phase 6

`CustomerOrdersService` uses the caller ID on list and detail. Unknown and unowned IDs share `ORDER_NOT_FOUND`. List uses a stable timestamp/UUID keyset on a stable result set. It resolves the cursor's database timestamp without truncating PostgreSQL microseconds. Detail returns saved decimal amounts and line/unit snapshots with chronological history and an owned payment summary. The per-unit return and settlement projection omits internal refund and employee evidence references. Neither read route changes operational state.

Details use multiple reads without a single snapshot. A concurrent transition can make snapshots observed in one response span different moments. A live filtered anchor whose status changes can invalidate a cursor. Those behaviors are risks to review, separate from the verified stable paging cases.

`CheckoutQuoteEntity`, quote items, bookings and order structures exist, but no quote/checkout service or public booking confirmation is registered. Cart display estimates and unit checks do not replace authoritative pricing or exact candidate revalidation. The existing payment confirmation operates on an already-created payment. An end-to-end production checkout-to-return journey has not been tested. [Orders service](../src/modules/orders/customer-orders.service.ts), [order entities](../src/modules/orders/entities/orders.entities.ts), the historical Phase 6 integration contract (`PHASE_6_INTEGRATION_CONTRACT.md` at `f2f5263`).

### Phases 7A and 7B

An order task references an order item with a physical unit. PostgreSQL requires one outbound task and one return task for each new item, and prevents differing assigned employees within each order's outbound batch. Admin assignment writes the authenticated actor and a shared assignment timestamp. An exact same-employee retry preserves these fields. Conflicting replacements are rejected. The order and its ASSIGNED history event commit together. Assigned employees use active scoped task reads and lose access when deactivated. The job title remains profile data.

Dispatch locks the order, validates the completed assignment across the outbound task set, checks that the company received every unit, resolves the customer's owned delivery address against the active zone, snapshots the company origin/customer destination and records task start plus SENT history. Handover completes the outbound tasks and records RECEIVED history without electronic customer acknowledgement or an inspection side effect. For CASH, the employee must confirm the full SYP payment that belongs to the order customer. The matching remittance, payment PAID update, collection ledger, task completion and history commit atomically. Delivery fee, rental, insurance and technician snapshots stay unchanged.

Technician assignment can link an active Technician's employee profile and the existing reservation in the same assignment transaction. It leaves the reservation fee, window and completion state alone. Dispatch/handover keep the technician gate closed even if an untrusted database row says COMPLETED. Phase 8 must deliver an authoritative, authenticated completion record linked to the order, reservation and assigned technician.

Failed delivery lacks approved outcome vocabulary, required reasons/evidence, order versus task attempt granularity, Admin follow-up and retry authorization. Existing commands do not record a failed attempt or trigger automatic retry or reassignment. [Tasks service](../src/modules/delivery/delivery-tasks.service.ts), [outbound workflow](../src/modules/delivery/delivery-workflow.service.ts).

### Phases 7C and 7D

Admin activates the existing return tasks for a handed-over order and assigns one employee to the entire return task set. The transaction locks the order and tasks, checks active verified employee eligibility and preserves audit evidence on retry. Pickup checks ownership of the exact task, order item, inventory unit and delivered customer address. A successful pickup and its initial RETURN inspection commit together. MISSING is separate and provides no path to a normal report or custody. No recovery or penalties were added.

Company arrival validates the same pickup, actor, unit, company location and RETURN report. It appends EMPLOYEE_RECEIVED linked to the report, completes that unit's task and appends same-state order history. No Admin custody endpoint is registered. Historical IN_CUSTODY, ARRIVED and COMPANY_RECEIVED evidence remains legacy data. It does not satisfy the employee receipt path.

PRE_DELIVERY is a separate authorized operation before dispatch and requires company receipt of the unit. Reports use the existing item/stage uniqueness and descriptive EXCELLENT/GOOD/FAIR/DAMAGED grades. The pickup employee explicitly supplies GOOD or NOT_GOOD as a separate insurance decision. PostgreSQL protects reports and evidence associations from updates/deletes and requires both a valid inspection on new pickup and matching custody on new return-task completion.

Existing media rows provide metadata only. Read responses omit file URLs. The repo lacks an approved private upload/storage adapter, server-side object verification, authenticated object ownership, a secure inspection association protocol and agreed media/size limits. Attachment authorization and live object validation require that integration. New attachment input is rejected. [Return service](../src/modules/delivery/return-custody.service.ts), [condition report service](../src/modules/condition-reports/condition-reports.service.ts).

### Phases 7E and 7F

The assigned pickup employee settles one item using a matching immutable initial report and paid original payment. The service now derives the refund method solely from the stored payment and rejects caller-supplied refundMethod. It can replay earlier records whose saved hash included the original method. No new schema was needed for this policy because migration 188 already validates the original paid payment method and amount in PostgreSQL.

GOOD returns the full stored per-unit insurance amount. ONLINE_MOCK checks the original mock reference, amount, SYP and idempotency key before issuing a simulated identifier. No real transfer occurs. CASH requires explicit attestation that the customer received the full amount from company funds. NOT_GOOD retains the same per-unit amount and adds no charge. Settlement, ledger, item state and history commit together. The original payment and order total are unchanged. Read-side progress is available through customer detail. [Settlement implementation](../src/modules/insurance/insurance-settlement.service.ts).

Only an active verified ADMIN can execute RECEIVED → RETURNED. PostgreSQL checks every required item for a completed return task, matching pickup, authoritative inspection and employee custody. A deferred constraint also requires matching actor-attributed Admin history in the transaction. An incomplete or missing unit blocks the transition. A competing transition is rejected after the first commit. Current enums/reads still accept historical IN_RENTAL and CANCELLED values. The new transition accepts only RECEIVED and creates no new lifecycle statuses. [Lifecycle service](../src/modules/orders/order-lifecycle.service.ts).

QUALITY_CHECKED and CLOSED have no runtime commands. Existing SQL quality checks require PRE_DELIVERY and RETURN evidence, an older separate insurance decision row with supporting evidence and pending owner payouts. The current model stores the authoritative decision on the RETURN report. Approval is needed on company-side inspection actors, per-unit outcomes/evidence, inventory readiness effect, and how the newer report maps to the quality gate without duplicating or overriding the financial decision. The owner payout method source and initialization transaction also need agreement. Existing closure SQL checks required return tasks and actual paid/confirmed owner payouts. A future closure service must additionally require approved quality evidence and completed applicable settlements, including valid retention, while rejecting unresolved refunds. An internal pending payout or settlement intent is insufficient.

## Authorization matrix and transaction integrity

| Actor | Scope |
|---|---|
| CLIENT | Owner-filtered order and payment APIs. No lifecycle or settlement writes. Owner earnings is scoped to the user's ownership. |
| EMPLOYEE + employee.task.read | Assigned task list and detail for an active profile. |
| EMPLOYEE + employee.task.update | Assigned outbound/return actions and settlement. Successful return pickup also needs condition_report.create. |
| Assigned EMPLOYEE + condition_report.create | PRE_DELIVERY on the matching outbound task, and RETURN only inside pickup. |
| ADMIN or assigned EMPLOYEE + condition_report.read | Admin-wide or assignment-scoped condition report and evidence metadata reads. |
| ADMIN | Task administration, outbound and return assignment, area mappings, and evidence-gated RETURNED. |

JWT identity supplies the actor. Operational commands use PostgreSQL transactions and order-first locking followed by relevant actors, tasks and payment/unit rows. Deferred constraints, unique evidence per task/stage, booking exclusion, idempotency uniqueness and append-only triggers backstop the application. Admin assignment fields are preserved by command policy. There is no reassignment history mechanism. The inventory describes which reads are explicitly transactional.

## Database and migration inventory

| Exact migration filename | Scope relevant to Phase 6 or 7 |
|---|---|
| `1735689600000-initial-schema.ts` | Orders/quotes/items/history, zones/locations/tasks, inspections/media, insurance, payments/remittances/idempotency and ledger. UUID FKs, item/stage and order/payment uniqueness, SYP and amount checks, GiST unit overlap exclusion, append-only order history/ledger. |
| `1735776000000-schema-integrity.ts` | Deferred task, booking, quality, insurance, payment, ledger and payout integrity. Defines shared assignment checks, immutable allocations and booking blocks, and one financial event per eligible reference. |
| `1790000000000-phase2-auth-integrity.ts` | Existing employee task read/update grants. Later auth migrations preserve active account and role enforcement. |
| `1800000000000-unified-user-ownership.ts` | Repoints owner relationships to users and adapts owner-dependent integrity and finance SQL. |
| `1810000000000-company-operations-and-security.ts` | Company receipt fields, company vs owner inventory, two new-flow rental task types, current closure checks and fixed normalized zone mappings. Historical task labels preserved. |
| `1830000000000-cart-line-item-unit.ts` | Requires a physical cart unit and quantity one. Stops on incompatible existing rows. |
| `1840000000000-return-unit-evidence.ts` | Append-only return event table, resource FKs, one pickup outcome through a partial unique index, custody/pickup FK and order/unit index. |
| `1850000000000-return-receipt-verification.ts` | Actor attribution, historical arrival/Admin receipt types and matching prerequisite FKs. Deferred one-employee rule across return tasks. |
| `1860000000000-condition-inspection-evidence.ts` | Report actor, structured findings, immutable explicit insurance decision, report-to-pickup actor FK, linked employee custody and append-only report/evidence protections. Adds condition report grants. |
| `1870000000000-return-inspection-integrity.ts` | Deferred guards reject successful pickup without matching report and decision, and return-task completion without corresponding custody. |
| `1880000000000-initial-inspection-settlement.ts` | Report/payment links, original payment reference, unique mock reference, CASH confirmation evidence and append-only settlement protection. Legacy decision-linked rows preserved. |
| `1890000000000-order-return-lifecycle.ts` | Shared all-item return predicate and deferred RECEIVED-to-RETURNED evidence/Admin-history constraint. |

The migration registry is wired in both [Nest](../src/database/database.module.ts) and the [CLI DataSource](../src/database/data-source.ts), with synchronize disabled. Phase 7 evidence migrations are forward-only. Clean installation, earlier-chain upgrade, populated historical report/custody upgrade and transaction rollback are exercised by the migration suite. Historical evidence remains intact and cannot qualify as a new pickup-linked report. No migration was added or edited for this audit.

## Verification before the 22-operation HTTP run

| Check | Actual result |
| --- | --- |
| `npm run lint` | Passed. |
| `npm run build` | Passed. |
| Focused Jest run against disposable PostgreSQL and loopback Redis | 3 suites passed, 11 tests passed, 37 filtered out. Covered customer reads, mock payment and ledger, migration constraints, and Phase 7 workflows. |
| Final Phase 7F fixture after adding the full runtime route inventory assertion | 1 suite passed, 1 test passed, 41 filtered out. The fixture also exercises return, condition inspection, settlement, replay, and injected rollback scenarios. All 22 inventory operations appeared in runtime Swagger. |
| Full Jest run against disposable PostgreSQL and loopback Redis | 23 suites passed, 1 failed. 203 tests passed, 1 failed. The existing static Swagger parity assertion at `auth.database.e2e.spec.ts:887` failed because the served OpenAPI document differs from the checked-in YAML. Runtime Orders, Cart, and Units examples appear in the diff. The earlier audit recorded this failure as well. |
| `git diff --check` | Passed. Git printed line-ending conversion warnings for existing working-tree changes. |

The fixture-induced HTTP 500 responses were assertions for transaction rollback. Verification used disposable databases and mock payment flows. No live refund, payout, or integrated checkout was verified.

### Files changed in this audit

- `src/modules/insurance/settle-insurance.dto.ts`
- `src/modules/insurance/insurance-settlement.service.ts`
- `src/modules/insurance/insurance-settlement.controller.ts`
- `src/modules/auth/auth.database.e2e.spec.ts`
- `docs/PHASE_6_AND_7_API_REFERENCE.md`
- `docs/PHASE_6_AND_7_IMPLEMENTATION_AUDIT.md`

## Known gaps and recommended work order

1. **Agree checkout and availability contracts.** Coordinate with Phase 5 on owned cart selection, authoritative prices, allocation and exact revalidation, cart-change invalidation, and address/FK retention. Then implement checkout and atomic initial tasks, payment and booking.
2. **Approve evidence storage.** Choose the private provider and authenticated ownership/verification protocol, supported types and size limits. Implement verified inspection attachment integration with independent security and rollback tests.
3. **Approve quality and closure contracts.** Set company-side roles and evidence requirements, inventory implications and payout method/evidence ownership. Integrate the newer reports with quality prerequisites. Verify closure with completed refunds or retentions and actual payout confirmations. Preserve original decisions.
4. **Agree failed-delivery policy and Phase 8 completion interface.** Specify outcomes, item/order scope, evidence, Admin follow-up and retry authorization. Keep the existing technician gate closed until trusted evidence is available.
5. **Resolve contract debt independently.** Evaluate detail snapshot consistency and cursor behavior under concurrent changes. Static Swagger parity and the malformed UUID regressions are covered in the new HTTP verification section.

The audit added no Phase 8 behavior, new status, alternate refund method, discount, penalty, missing-unit recovery, or real payment gateway integration.

## Complete Runtime API HTTP Coverage

The shared HTTP test sends missing-token, invalid-token and wrong-role requests to each of the 22 exact method/path pairs and checks 401, 401 and 403 respectively. It also checks 400 for every malformed UUID path parameter as an authorized actor and 403 on employee routes when the role has no permission grants. The fixture column identifies the tests that send authorized requests. PASS here means the stated scenarios passed. The matrix lists the specific assertions exercised and does not imply a separate failure injection or permission mutation for every operation.

| ID | Method | Runtime path | Actor and permission | Success HTTP | PostgreSQL evidence | Validation and authorization beyond shared checks | Replay / concurrency | Result | Fixture |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | `/api/v1/orders` | CLIENT | 200 owned page | Stored IDs, IN_RENTAL and stable paging | Status, cursor, size; owner scope | Read | PASS | O |
| 2 | GET | `/api/v1/orders/{orderId}` | CLIENT | 200 stored order detail | Snapshots, payment and append-only history | Malformed 400; foreign and unknown 404 | Read | PASS | O |
| 3 | POST | `/api/v1/payments/{paymentId}/online-mock/confirm` | CLIENT | 200 PAID | One collection ledger row; wrong-method payment stays pending | Malformed 400, foreign 404, CASH 422 | Concurrent same-key replay; conflicting payment 409 | PASS | O, S |
| 4 | GET | `/api/v1/owner/earnings` | CLIENT | 200 aggregate and owned payouts | Three payout headers with matched items; two owned pages; other owner excluded | Bad cursor and oversized page 400 | Read | PASS | S |
| 5 | GET | `/api/v1/delivery/tasks` | EMPLOYEE + employee.task.read | 200 assigned page | Scoped IDs and two page results | Inactive employee 403; filter and page navigation | Read | PASS | A |
| 6 | GET | `/api/v1/delivery/tasks/{taskId}` | EMPLOYEE + employee.task.read | 200 assigned detail | Returned task belongs to caller | Foreign 404; inactive employee 403 | Read | PASS | A |
| 7 | GET | `/api/v1/admin/delivery/tasks` | ADMIN | 200 task page | Unassigned tasks match fixture | Assignment filter | Read | PASS | A |
| 8 | GET | `/api/v1/admin/delivery/tasks/{taskId}` | ADMIN | 200 task detail | Independent fixture task ID | Shared auth checks | Read | PASS | A |
| 9 | GET | `/api/v1/admin/delivery-zones` | ADMIN | 200 two fixed zones | IDs and names match SQL | Shared auth checks | Read | PASS | S |
| 10 | POST | `/api/v1/admin/delivery-zones/{zoneId}/areas` | ADMIN | 201 mapping | Stored zone FK and fields verified directly | Missing/unknown fields and malformed ID 400 | Normalized duplicate 409 | PASS | S |
| 11 | DELETE | `/api/v1/admin/delivery-zones/areas/{areaId}` | ADMIN | 200 deleted | SQL verifies removal | Malformed 400 | Repeated delete 404 | PASS | S |
| 12 | PATCH | `/api/v1/admin/orders/{orderId}/delivery-assignment` | ADMIN | 200 assigned | Assignee, timestamps, order status and unaffected order; injected rollback | Ineligible targets rejected | Concurrent conflicting assignment; exact retry preserves evidence | PASS | A, B, F |
| 13 | PATCH | `/api/v1/delivery/orders/{orderId}/dispatch` | EMPLOYEE + employee.task.update | 200 SENT | Task and order workflow verified downstream | Technician gate 409 | State-gated | PASS | B, F |
| 14 | PATCH | `/api/v1/delivery/orders/{orderId}/handover` | EMPLOYEE + employee.task.update | 200 RECEIVED | Payment, remittance, ledger, tasks, history; injected rollback | Wrong assignee and incorrect CASH amount rejected | Competing handovers; no duplicate collection | PASS | B, F |
| 15 | PATCH | `/api/v1/admin/orders/{orderId}/return-assignment` | ADMIN | 200 assigned | Return task batch and shared assignment | Handover prerequisite enforced | Concurrent conflicting assignments and replays | PASS | B, F |
| 16 | PATCH | `/api/v1/delivery/tasks/{taskId}/return-pickup` | EMPLOYEE + employee.task.update (+ condition_report.create for PICKED_UP) | 200 PICKED_UP/MISSING | Task and immutable report/event persisted | Unit/outcome/evidence and assignee checks | Concurrent pickup; duplicate rejected | PASS | B, F |
| 17 | PATCH | `/api/v1/delivery/tasks/{taskId}/company-arrival` | EMPLOYEE + employee.task.update | 200 EMPLOYEE_RECEIVED | Receipt evidence and task completion; injected rollback | Missing pickup and wrong site/actor rejected | Concurrent arrival; duplicate rejected | PASS | F |
| 18 | POST | `/api/v1/orders/{orderId}/items/{orderItemId}/condition-inspections` | EMPLOYEE + condition_report.create | 201 PRE_DELIVERY | Stored report and stage; injected rollback | Stage/findings and assignment checks | Concurrent duplicate rejected | PASS | F |
| 19 | GET | `/api/v1/orders/{orderId}/condition-inspections` | ADMIN or EMPLOYEE + condition_report.read | 200 report list | Reports from workflow visible | Scoped reads | Read | PASS | F |
| 20 | GET | `/api/v1/condition-inspections/{inspectionId}` | ADMIN or EMPLOYEE + condition_report.read | 200 report | Metadata read; private file URL omitted | Unassigned employee 404 | Read | PASS | F |
| 21 | POST | `/api/v1/orders/{orderId}/items/{orderItemId}/insurance/settle` | EMPLOYEE + employee.task.update | 200 refund or retain | Mixed per-unit results, ledger, history; injected rollback | Caller method rejected, CASH attestation enforced | Concurrent replay, legacy replay and payload conflict | PASS | B, F |
| 22 | PATCH | `/api/v1/admin/orders/{orderId}/returned` | ADMIN | 200 RETURNED | One actor-attributed history row; injected rollback | Incomplete evidence rejected | Concurrent 200/409 | PASS | F |

Fixture references in [auth.database.e2e.spec.ts](../src/modules/auth/auth.database.e2e.spec.ts):

- **O** — `lists and reads only owned orders, preserving timestamp precision and status history`.
- **S** — `tests Phase 6 and 7 supporting earnings and zone routes with PostgreSQL readback`.
- **A** — `scopes Phase 7A task reads and serializes Order-level assignment`.
- **B** — `dispatches and completes Phase 7B CASH delivery atomically and blocks unresolved technician visits`.
- **F** — `verifies Phase 7C custody and Phase 7D inspections, Phase 7E settlement and Phase 7F return with authorization and rollback`.
- The common negative-authentication and Swagger registration checks are in `tests all 22 Phase 6 and 7 operations over HTTP for authentication, permissions and path validation`.

Malformed payment, zone and adjacent Finance UUIDs now return 400 before reaching PostgreSQL. The underlying defect was missing controller parameter parsing. Expected 500 responses remain in isolated tests where database constraints are injected to prove rollback.

The workflow used previously persisted fixture orders. Checkout-driven task creation, booking and authoritative Phase 5 pricing/allocation remain blocked. Private uploads require a storage integration. Technician completion requires trusted completion evidence. Failed-delivery retries require an approved outcome contract. QUALITY_CHECKED and CLOSED lack approved evidence and payout integration. Live refunds and real provider payouts were outside scope.


The focused run passed 11 tests across two suites, including the migration chain. Exact static Swagger parity passed. See the [API test report](PHASE_6_AND_7_API_TEST_REPORT.md) for reproduction commands, full-suite results and scenario coverage limits.
