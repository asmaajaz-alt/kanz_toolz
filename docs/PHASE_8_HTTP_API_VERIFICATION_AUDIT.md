# Phase 8 HTTP API verification audit

## Scope and result

The audit covered five Technician Visit operations. All five returned HTTP 200 on the NestJS HTTP server with a disposable PostgreSQL database. The selected Jest run passed **2 cases with 0 failures**. The two cases contain the HTTP contract, identity and authorization matrix and the PostgreSQL business-rule and concurrency scenarios. The other 47 cases in the same file were outside the selection.

The role and route assertions use the actual application router, JWT strategy, controller, service and database. PostgreSQL fixtures supplied the actors and orders. A provider was represented by a verified owner account with the Client role, which is how the application models provider capability. Payment confirmation, delivery assignment, dispatch, handover and the customer payment projection were exercised solely as controls or prerequisites for the scoped visit behaviors. These control routes did not receive independent endpoint audits or enter the operation count.

| Operation ID | Method and route | Successful HTTP execution | Authentication tests | Authorization tests | Validation tests | Business-rule tests | Error-response tests | Database verification | Final result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `AdminTechnicianVisitsController_review_v1` | `GET /api/v1/admin/orders/{orderId}/technician-visit` | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| `AdminTechnicianVisitsController_assign_v1` | `PATCH /api/v1/admin/orders/{orderId}/technician-visit/assignment` | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| `AdminTechnicianVisitsController_confirmCashRefund_v1` | `POST /api/v1/admin/orders/{orderId}/technician-visit/cash-refund` | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| `TechnicianVisitsController_detail_v1` | `GET /api/v1/technician/orders/{orderId}/visit` | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| `TechnicianVisitsController_complete_v1` | `POST /api/v1/technician/orders/{orderId}/visit/completion` | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |

## Evidence

- **Common contract.** All routes rejected missing, malformed and expired JWTs with 401, and wrong roles with 403. Unknown order UUIDs and orders without a reservation produced 404, and malformed route UUIDs produced 400. Each operation's method, path, operation ID and bearer requirement matched the runtime registry, generated OpenAPI, served JSON/YAML and frontend YAML. The five Postman entries matched route, method and token variable. Their three request bodies validated against the runtime schemas after placeholder substitution. HTTP success bodies and the contract matrix's error bodies were checked against the documented schemas.
- **Admin review.** Verified frozen SYP 17.00 fee, the original preferred window, pending unassigned state, assignment history, failed evidence, fee decision, and subsequent refund. Unauthorized responses used the error schema and exposed no visit data.
- **Assignment.** Tested active, inactive, unlinked and nonexistent technicians, technicians linked to inactive employees, malformed JSON, missing fields, extra fields and invalid technician UUIDs. Same-assignee retry preserved the timestamp and produced one history row. Reassignment preserved the frozen fee and window and the outbound assignee. PostgreSQL rejected direct updates to assignment history. Concurrent overlapping assignments produced one success and one conflict. Adjacent windows and overlaps with pending, completed and cancelled reservations were accepted.
- **CASH refund.** Omitted, false, string and null attestations were rejected. A valid Admin attestation against a verified original CASH remittance returned SYP 17.00 and replayed the same response concurrently. The refund row recorded actor, original payment and order with a unique reservation link. The original payment, remittance, checkout components and order status matched their pre-refund values. Uncollected CASH returned 409 `NO_REFUND_DUE`, with no refund row. A failed visit on an unpaid mock payment returned `ORIGINAL_PAID_PAYMENT_REQUIRED`, and the paid mock case returned `CASH_REFUND_NOT_APPLICABLE`.
- **Technician detail.** The assigned active technician returned 200. Another technician, an employee with no technician record and the assigned technician while inactive received 404. The success schema restricts the response to permitted visit and destination fields, with no internal financial details.
- **Completion.** Tested both outcomes, server-generated timestamp, unsupported outcome, forbidden identity and timestamp fields, inactive and unrelated actors, immutable evidence, matching concurrent replay and conflicting outcome. Reassignment and completion racing on the same row produced one valid winner. Completion evidence and subsequent cancellation or completion status were checked in PostgreSQL. Status alone kept dispatch blocked. Successful linked evidence allowed dispatch and handover after their existing prerequisites. Failed evidence kept both blocked, prevented reopening and reassignment, and released the reservation window for a new assignment.

| Financial fixture | Persisted decision | Verified financial effect |
| --- | --- | --- |
| ONLINE_MOCK already collected | `ONLINE_MOCK_REFUNDED` | One full frozen-fee refund linked to the paid payment, preserving its original amount |
| ONLINE_MOCK pending at failure | `ONLINE_MOCK_REFUND_PENDING` | Later confirmation atomically collected and refunded the fee. Replays produced one refund. Injecting a refund write failure rolled back both collection and its ledger entry. |
| CASH already collected | `CASH_REFUND_PENDING` | Admin confirmation recorded one disbursement and preserved the original collection. |
| CASH never collected | `NO_REFUND_DUE` | No disbursement or refund row. Pending amount due was SYP 100.00 against an unchanged original SYP 117.00. Direct gross remittance and paid-state writes were rejected. |

## Negative requests and exclusions

No unexpected API failures were observed in the passing run. The two deliberate HTTP 500 responses verified rollback.

| Request in the recorded run | Expected | Actual |
| --- | --- | --- |
| `POST /api/v1/technician/orders/b702352f-92c4-45da-935c-eb0ec9d27a7d/visit/completion` with `{"outcome":"UNABLE_TO_COMPLETE"}` and the assigned Technician token, with the refund insert forced to fail | 500 and atomic rollback of the failure submission | 500. No completion evidence was kept. The reservation remained CONFIRMED and a competing assignment still conflicted. |
| Control request `POST /api/v1/payments/202dc5c2-1b04-4d82-8f8f-0a8a91997e0c/online-mock/confirm` with the owning Client token and fixture idempotency key, with the refund insert forced to fail | 500 and rollback of original mock collection | 500. Payment stayed pending and no collection ledger entry was written. |

Physical cash transfer was outside the HTTP audit. The successful CASH scenario validates the Admin's authenticated attestation and its persisted amount and relationships using a disposable prior-remittance fixture. The audit did not fabricate a paid CASH payment without its required remittance to force the defensive `ORIGINAL_CASH_COLLECTION_REQUIRED` branch. It verified the supported no-collection path and its database guards.

## Commands and worktree

- `npm test -- --runInBand src/modules/auth/auth.database.e2e.spec.ts -t "Phase 8 scoped audit"` passed with local disposable PostgreSQL and scoped Redis. The two injected HTTP 500 responses were assertions within the passing business case.
- The checkout was on `Sana-aftrer-merge` at `04747bf` with pre-existing worktree changes. The audit added a contract test and moved the existing technician scenarios into a separately runnable scoped test. No production business logic, API contract, configuration or environment file changed. No existing changes were discarded. No branch was created or switched, and no merge or commit was made.
