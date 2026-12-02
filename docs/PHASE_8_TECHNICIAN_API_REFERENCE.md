# Technician API reference

## Customer order detail

`GET /api/v1/orders/{orderId}` uses operation ID `CustomerOrdersController_detail_v1`.

A signed-in Client can read an order they own. The path parameter must be a UUID. The request has no body or idempotency key.

HTTP 200 returns the existing `data` order detail with the following fields.

| Field | Type | Meaning |
| --- | --- | --- |
| `technicianRequested` | Boolean | Whether checkout included a visit |
| `technicianFee` | SYP decimal string | The fee frozen at checkout |
| `technicianVisit` | Object or null | The current reservation, when present |
| `technicianVisit.startsAt`, `technicianVisit.endsAt` | Date-time strings | The preferred window frozen at checkout |
| `technicianVisit.status` | Enum | Stored reservation status. Values are `PENDING`, `CONFIRMED`, `COMPLETED` and `CANCELLED`. |
| `technicianVisit.assignedAt` | Date-time string or null | When Admin assigned the reservation, if assigned |

Errors use the standard `error` envelope with `code`, `message` and `details`. The endpoint returns 400 for malformed UUIDs, 401 for missing or invalid authentication, 403 when the Client role is absent, and 404 for an unknown or foreign order.

`payment.amount` retains the gross checkout snapshot. Use `payment.amountDue` for the net pending balance after any failed technician fee decision. It is null for payments outside the pending state.

## Request and checkout

On the existing `PATCH /api/v1/cart` endpoint the caller sets `technicianRequested` and supplies `technicianStart` and `technicianEnd` for a requested visit. The end must be after the start. The request schema excludes `technicianId`. Quotes snapshot the fee and window and confirmation creates the reservation with the single checkout payment.

## Admin and assigned technician operations

All paths use a UUID `orderId`. Success responses are HTTP 200 inside the standard `data` envelope. Typical errors are HTTP 400 for malformed UUIDs, invalid or extra body fields, 401 for missing authentication, 403 for a wrong role, 404 for a missing visit or a visit outside the employee's assignment, and 409 for conflicting state. Conflict details are in `error.message`.

| Method and path | Operation ID | Authorization and contract |
| --- | --- | --- |
| GET `/api/v1/admin/orders/{orderId}/technician-visit` | `AdminTechnicianVisitsController_review_v1` | ADMIN. Returns the reservation, fee, current assignment, assignment history, nullable evidence, nullable fee decision and nullable refund. |
| PATCH `/api/v1/admin/orders/{orderId}/technician-visit/assignment` | `AdminTechnicianVisitsController_assign_v1` | ADMIN. Provide only a UUID `technicianId`. Returns order ID, technician ID, assignment time and `CONFIRMED`. Repeating the current assignment before completion returns the original time. Conflicts include `TECHNICIAN_NOT_ELIGIBLE`, `TECHNICIAN_WINDOW_CONFLICT` and `TECHNICIAN_VISIT_NOT_ASSIGNABLE`. |
| GET `/api/v1/technician/orders/{orderId}/visit` | `TechnicianVisitsController_detail_v1` | EMPLOYEE with an active technician profile assigned to this reservation. Returns order ID, preferred window, reservation status, destination, and nullable outcome and submission time. |
| POST `/api/v1/technician/orders/{orderId}/visit/completion` | `TechnicianVisitsController_complete_v1` | Assigned technician only. Body contains only `outcome`, either `COMPLETED` or `UNABLE_TO_COMPLETE`. Returns the outcome, server submission time and nullable fee decision. Matching retries replay the same record. A different outcome returns `TECHNICIAN_OUTCOME_ALREADY_RECORDED`. Initial submission requires a confirmed assignment. |
| POST `/api/v1/admin/orders/{orderId}/technician-visit/cash-refund` | `AdminTechnicianVisitsController_confirmCashRefund_v1` | ADMIN. Send `{"cashDisbursed":true}` to record actual full disbursement after verifying original collection. Returns amount, method, nullable refund reference and refund time. Check the original payment and the visit's refund record before disbursing. Duplicate submissions replay the stored confirmation. |

Dispatch and handover return HTTP 409 with `TECHNICIAN_COMPLETION_UNAVAILABLE` in `error.message` until evidence with outcome `COMPLETED` matches the order, reservation and current technician. Successful evidence sets the reservation to `COMPLETED`. An outcome of `UNABLE_TO_COMPLETE` sets it to `CANCELLED` and releases the window in the same transaction. The immutable evidence distinguishes a failed visit from other cancellations, and the failed order stays blocked. Reassignment and reopening are rejected.

Completion and Admin review return `feeDecision`, which is null for a visit without a failed outcome. It captures the initial disposition, frozen fee and server timestamp. Completion retries replay that decision. Admin review also reports the separate refund record when a later disbursement or mock refund completes.

| Disposition | Financial behavior |
| --- | --- |
| `ONLINE_MOCK_REFUNDED` | Refunds the full frozen fee against the already collected original mock payment. |
| `ONLINE_MOCK_REFUND_PENDING` | Later mock confirmation records gross collection and full fee refund atomically, leaving only the other components as a net charge. |
| `CASH_REFUND_PENDING` | The original paid payment and full remittance are verified. Admin can confirm actual disbursement exactly once. |
| `NO_REFUND_DUE` | The pending CASH fee was never collected. The frozen fee is waived, there is no disbursement, and the refund confirmation endpoint returns HTTP 409 `NO_REFUND_DUE`. PostgreSQL rejects remittance and settlement of the gross payment. The other payment components remain pending and the failed order stays blocked from handover. |
