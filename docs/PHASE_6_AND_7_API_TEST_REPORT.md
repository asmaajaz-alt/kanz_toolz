# Phase 6 and 7 runtime API test report

## Environment and fixture design

Supertest sent HTTP requests to a NestJS application initialized with the main module, global DTO validation, exception handling and response envelopes. The shared suite created a generated `kanz_auth_e2e_*_test` PostgreSQL database and ran the real migration chain with synchronization disabled. It dropped that database on teardown. Redis used a unique run prefix on loopback with prefix-scoped cleanup. The WhatsApp sender used a test double. Payments, refund references and payouts in fixtures were local database records or in-process mocks.

The fixtures cover multiple verified customers, an ADMIN-only actor for role checks, active and inactive employee profiles, assigned and unassigned tasks, physical units, addresses, seeded delivery zones, paid and pending payments, condition reports, and per-unit settlement records. Fixture orders were persisted with the same database constraints as the runtime workflow. The CASH workflow checks full collection at handover. The separate mock workflow reaches RETURNED with both a refund and a retention. Earnings fixtures use payout items matched to stored order-item owner amounts. The earnings paging fixture uses millisecond-aligned timestamps and does not verify sub-millisecond payout paging.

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



## Swagger and fixes

- The full static OpenAPI document was refreshed from the registered runtime application. Tests still assert exact equality with the served JSON and runtime document and compare all routes against the HTTP adapter. The Postman equality assertion now explicitly covers the Auth, Account, Health and Admin/Employee routes represented by that collection.
- Payment, delivery-zone and adjacent Finance controllers now parse UUIDs before repository access. Targeted HTTP tests verify 400 for malformed payment, zone, area and payout IDs. Finance success operations are outside the 22-operation inventory.
- Earlier fixture attempts failed on invalid test phone length, self-rental and payout amount/item constraints. The final fixture uses valid phone suffixes, distinct rentals and matching payout items. Database protections stayed enabled.

## Reproduction and totals

Set these PowerShell variables on a machine with local PostgreSQL and Redis and the existing test credentials available in `.env`.

```powershell
$env:DATABASE_HOST = '127.0.0.1'
$env:DATABASE_NAME = 'kanz_unused_phase6_7_audit_test'
$env:REDIS_HOST = '127.0.0.1'

node --env-file=.env ./node_modules/jest/bin/jest.js --runInBand src/modules/auth/auth.database.e2e.spec.ts src/database/migrations/migration-chain.database.e2e.spec.ts -t 'all 22|supporting earnings|matches all registered|Phase 7[ABF]|lists and reads only owned|migration'
node --env-file=.env ./node_modules/jest/bin/jest.js --runInBand
npm run lint
npm run build
git diff --check
```

| Check | Result |
| --- | --- |
| Authorized HTTP coverage | 22 of 22 operations returned the expected success status in the documented scenarios. |
| Shared access and path checks | All 22 operations returned 401 for missing and invalid JWTs and 403 for wrong roles. Authorized malformed UUID checks and employee permission denials passed. |
| Focused HTTP and PostgreSQL migration run | 2 suites passed, 11 tests passed, 37 filtered out. All four migration-chain cases ran. |
| Full Jest | 24 suites passed, 206 tests passed, zero failures. |
| Swagger | Runtime inventory and exact static/served/runtime parity passed. Static OpenAPI 3.1 contains 78 paths and 101 operations across the application. |
| Lint, build and diff | Passed. |

Coverage limits include route-specific rollback injection for selected transaction-heavy writes and targeted ownership and deactivation fixtures. The matrix lists the scenarios actually exercised. Dedicated failure injection was not repeated for zone writes, standalone dispatch or every return operation. Validation of every field combination, every inactive or foreign employee scenario and behavior under concurrent reads was not exhaustive.

## Files changed for this coverage run

- `src/modules/payments/payments.controller.ts`
- `src/modules/delivery/delivery-zones.controller.ts`
- `src/modules/finance/finance.controller.ts`
- `src/modules/auth/auth.database.e2e.spec.ts`
- `docs/Kanz-Tools-Frontend-Swagger-v1.1.yaml`
- `docs/PHASE_6_AND_7_IMPLEMENTATION_AUDIT.md`
- `docs/PHASE_6_AND_7_API_REFERENCE.md`
- `docs/PHASE_6_AND_7_API_TEST_REPORT.md`

The test run only applied migrations to disposable databases. No migration source changed.
