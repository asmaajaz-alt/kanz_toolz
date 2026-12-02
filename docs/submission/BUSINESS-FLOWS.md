# Business flows

These diagrams follow the current services and the `advance_customer_order` function. Status names come from `src/database/enums.ts`.

## Phone OTP and refresh

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant DB
  participant Outbox
  Client->>API: POST /auth/register
  API->>DB: store user and OTP hash
  API->>DB: write outbox event
  Outbox->>Client: WhatsApp or mock OTP
  Client->>API: POST /auth/verify-otp
  API->>DB: consume OTP and issue refresh family
  API-->>Client: access JWT and refresh token
  Client->>API: POST /auth/refresh-token
  API->>DB: revoke old token and store replacement
  API-->>Client: new pair
```

Reuse of a revoked refresh token revokes the family. Password reset consumes a one-time grant and revokes refresh sessions. The OTP outbox is `OtpOutboxService`, which polls about once a second.

## Publication and approval

```mermaid
flowchart LR
  client[CLIENT creates publication request] --> pending[PENDING]
  pending --> admin{ADMIN or SUPER_ADMIN review}
  admin -->|reject| rejected[REJECTED]
  admin -->|approve| unit[APPROVED unit linked to the request]
  unit --> shipment[Admin records shipment and receipt]
  shipment --> catalog[Public only when approved, active, received, and catalog is active]
```

The owner is the requesting user. Approval does not create a provider account.

## Cart, availability, and quote

```mermaid
flowchart TD
  catalog[Public catalog and packages] --> cart[CLIENT cart lines and unit items]
  cart --> check[POST /availability/check or /availability/cart]
  check --> quote[POST /quotes]
  quote --> hold[Quote stays PENDING for its expiry window]
  hold --> confirm[POST /quotes/:quoteId/confirm]
```

The quote is the priced snapshot. Checkout is the step that inserts `unit_blocks`. An overlapping block fails with the exclusion constraint.

## Checkout and payment

```mermaid
flowchart TD
  confirm[Checkout transaction] --> order[Order PENDING]
  confirm --> blocks[unit_blocks]
  confirm --> tasks[DELIVERY_TO_CLIENT and RETURN_PICKUP tasks]
  confirm --> payment[Payment PENDING]
  payment --> method{Method}
  method -->|ONLINE_MOCK| paid[Payment marked PAID in the same transaction]
  method -->|CASH| later[Stays PENDING until handover collection]
```

A repeated checkout uses an idempotency key. Confirming an already pending online payment is `POST /payments/:paymentId/online-mock/confirm`.

## Order lifecycle

```mermaid
flowchart LR
  pending[PENDING] --> assigned[ASSIGNED]
  assigned --> sent[SENT]
  sent --> received[RECEIVED]
  received --> returned[RETURNED]
  returned --> checked[QUALITY_CHECKED]
  checked --> closed[CLOSED]
```

Employees dispatch `ASSIGNED` to `SENT` and hand over `SENT` to `RECEIVED`. Cash can be collected at handover. `advance_customer_order` performs `RECEIVED` to `RETURNED` to `QUALITY_CHECKED` to `CLOSED` when return evidence and financial completeness allow it. The application callers are return pickup, insurance settlement, and online payment confirmation when the order is already `QUALITY_CHECKED`. `CANCELLED` exists. `IN_RENTAL` is in the enum and is not the normal transition written by these services.

## Insurance

```mermaid
flowchart TD
  pickup[Return pickup and condition report] --> settle[EMPLOYEE settles the assigned item]
  settle --> decision{Inspection decision}
  decision -->|GOOD| refund[Refund by the original CASH or ONLINE_MOCK method]
  decision -->|NOT_GOOD| retain[Insurance retained]
  refund --> ledger[Ledger entry]
  retain --> ledger
  ledger --> advance[advance_customer_order]
```

The settlement route requires an idempotency key. A replay returns the stored response.

## Technician visit

```mermaid
flowchart TD
  quote[Quote with technician window] --> reservation[Reservation created at checkout]
  reservation --> assign[ADMIN assigns an eligible technician]
  assign --> visit[EMPLOYEE completes COMPLETED or UNABLE_TO_COMPLETE]
  visit -->|unable and cash refund is due| cash[ADMIN confirms cash refund]
```

Assigning the same confirmed technician again does not create a second activity record.

## Payout

```mermaid
flowchart LR
  pending[Payout PENDING] --> approved[ADMIN approves]
  approved --> paid[ADMIN confirms CASH or ONLINE_MOCK]
  paid --> ledger[OWNER_PAYOUT_PAID ledger entry]
```

The owner amount comes from the rental split stored on the order item. Checkout totals that include insurance, delivery, or technician fees are not the commission base.

## Reviews

```mermaid
flowchart TD
  closed[Order CLOSED] --> optional{Customer chooses to review}
  optional -->|no review| done[Order stays closed]
  optional -->|TOOL review| save[One review for that order item and user]
  save --> public[Public list only if the unit is publicly listed]
```

Rating is 1 to 5. Comment is optional. Owner reviews are not accepted or returned.

## Notifications

```mermaid
flowchart TD
  success[Business transaction succeeds] --> row[Insert notifications row]
  row --> commit[Commit]
  commit --> push{Firebase credentials present}
  push -->|no| app[In-app row remains]
  push -->|yes| fcm[FCM HTTP v1 web push]
  fcm -->|invalid token| drop[Delete device token]
  fcm -->|other failure| app
```

Push does not run when the transaction throws. A push failure does not delete the notification row or undo the business change.
