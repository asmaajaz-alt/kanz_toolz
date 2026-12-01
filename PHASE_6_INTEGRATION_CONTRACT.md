# Phase 6 integration contract

## Phase 3–5 dependency

The signatures below describe the required behavior. The owning developer should confirm the concrete method names and return types. No matching quote/allocation provider was found on the inspected branch.

| Capability | Required inputs | Required result |
|---|---|---|
| Read checkout cart | Existing TypeORM `EntityManager`, authenticated client ID, distinct selected cart line IDs | Owned active cart ID and state or revision, stable line IDs, package ID and package type, line label, rental start/end, delivery address ID, optional technician window, and requested items. Each custom item carries the selected physical unit and variant. Each curated item carries variant and quantity. |
| Allocate and price candidates | Same manager, authenticated client ID and selected cart snapshot | Exactly one row per physical unit with line ID, unit ID, variant ID, owner user ID or explicit company ownership, precise rental interval, binding eligibility, rental amount, unit insurance, commission and owner amount in SYP. Use existing availability/eligibility logic, retain custom unit selection and use lowest-price eligible units for curated packages with a deterministic tie break. |
| Resolve address and fee | Owned address ID and the selected customer context | A valid saved address and a single active delivery zone and fee. Existing `resolveAddress(city, area)` returns `{ id, name, deliveryFee }`. Confirm a transaction-aware entry point for checkout. |
| Revalidate at confirmation | Same transaction manager, user, quote identity, cart binding and quoted candidate rows | Exact unit, interval, eligibility and amount agreement, or typed failure. Reject changes to delivery zone or fee, insurance, technician fee, cart contents, price, owner, or availability. Quote creation makes no booking blocks. |
| Provide technician quote data | At most one valid preferred visit window and current applicable fee settings | Window and single fee, with no technician identity or reservation. Phase 8 confirms availability and assignment independently. |

Use exact decimals in storage and arithmetic. Use half-open booking periods and test adjacency. Monetary totals derive from authoritative inputs. A CLIENT cannot supply prices, owner IDs, employee assignments or payment status. Preserve existing structured errors and agree their stable public codes. Expected classes are 400 for malformed input, 404 for inaccessible resources, 409 for stale or expired quotes, booking conflicts and idempotency misuse, and 422 for ineligible address/zone or unsupported service options.

## HTTP and persisted quote binding

The legacy proposal uses `POST /checkout/quote` with `startAt`, `endAt`, `addressId`, unique bounded `cartLineIds` and optional `technicianAppointment`. It returns an opaque `quoteToken`, `expiresAt`, currency, component totals and per-unit snapshots. `POST /checkout/orders` accepts the token and `paymentMethod` with `Idempotency-Key`. Before implementation decide:

1. Which Phase 3–5 branch and service expose curated allocation and transaction-aware quote revalidation. Provide callable contracts or the pending PR/commit and an integration fixture.
2. Whether quote creation takes the cart's saved per-line periods/address or accepts the legacy request-level selections. Confirmation always uses the persisted quote under the proposal. In either case define how confirmation verifies the same owned address when quote rows do not store it and both addresses can share one zone.
3. How cart mutation invalidates or preserves outstanding quote snapshots without violating the quote-item foreign key. Specify what a customer sees after removal, and evidence retention after checkout. Agree which customer/address/catalog fields need immutable snapshots.
4. What quote TTL and token limits the current frontend contract will publish. Define the authoritative policy for an absent active insurance policy and when company-owned units enter the rentable pool. The legal state of a stale historical quote must not grant a booking.
5. Where deterministic `ONLINE_MOCK` confirmation belongs in the client sequence. Legacy checkout describes simulation inside confirmation, while the running API exposes a separate idempotent confirmation operation. Agree when an unpaid online order becomes operationally assignable. Keep approved success-only behavior in either sequence.
6. Which permission and approved API shape expose Admin operational order actions, and which append-only ledger entries Phase 6 writes at collection versus later inspection and settlement. Keep one checkout collection entry per payment and avoid duplicate revenue accrual across phases.

## Phase 7 and Phase 8 consumption

- Phase 7 consumes the order ID, each order item/physical unit, the snapped delivery address and zone/fee, rental windows, payment status, and the two mandatory task records per item. It supplies actor identity, assigned delivery task, full cash collection evidence and, on return, inspection decisions/evidence. Order transitions and history share one transaction. Refunds/retention require inspection and the per-item amount.
- Phase 8 consumes order ID, optional preferred window and snapshotted fee. It owns technician selection, booking and completion. The client never assigns a technician at checkout.
- Finance continues to own payouts. Phase 6 uses the existing payment and ledger schema. Later transitions use evidenced settlement and payout state to close an order.
- Use the existing authentication guard and response envelope. Employee access stays assigned-task scoped. Browser checkout requires `Idempotency-Key` in the CORS allowlist.

## Proposed Phase 5 handoff

The signatures below are proposed TypeScript interfaces. Phase 5 should supply provider tokens, module exports, a PR/commit and a joint database-backed fixture. All calls participate in the caller's transaction.

| Proposed interface | Phase 5 responsibilities |
|---|---|
| `readCheckoutSelection(manager, { userId, cartId, cartLineIds }) → CartSelection` | Lock/verify the selected owned active cart and return line and package identity/type, periods, owned address reference, technician window and requested items. Include fixed custom units and curated requests by variant and quantity. Provide an agreed cart freshness signal if invalidation alone is insufficient. |
| `allocateCheckoutUnits(manager, selection) → AllocatedUnit[]` | Reuse Phase 5 eligibility, catalog, pricing and availability. Return one concrete unit per allocation with source line, variant, owner, dates and exact decimal price, insurance and commission split. Preserve explicit custom picks and deterministic curated allocation. Provide no reservation on quote. |
| `resolveCheckoutCharges(manager, selection) → CheckoutCharges` | Reuse the delivery-zone resolver with the caller's manager. Resolve the owned address, active zone and once-per-order SYP charge, and provide optional technician window and fee under existing policy. Return enough address identity and facts to detect a changed saved address under the approved retention policy. |
| `revalidateCheckoutSelection(manager, persistedQuote) → void` | Check the original exact units, ranges, eligibility, owner, address/zone and amounts against the current authoritative data. Report changed, missing or unavailable inputs using agreed domain errors. Return no replacement unit or recalculated checkout charge. |
| Cart mutation integration | Take the same cart-first lock used by issuance and confirmation and invoke the agreed pending-quote invalidation hook in the mutation transaction. Phase 6 owns quote lifecycle/persistence. Phase 5 owns adopting the hook on add, remove, quantities where supported, dates, addresses and technician changes. Align cart deletion with the approved FK change. |

Phase 5 should provide fixtures covering a custom unit, a curated selection, changed pricing/insurance, address edits within one zone, availability conflicts, and all mutation paths. Both developers must verify concurrency across quote issuance, mutation and confirmation with PostgreSQL. Revalidation checks live conditions against snapshots and must leave the saved quote data intact.

### Approval register

- Amend Technical Decisions §19.2 for persisted address binding. Agree source precedence at quote creation, single-address validation, address-edit/delete handling, and which original address data may be retained and returned.
- Approve immutable quote-line storage, optional live reference, legacy backfill eligibility and protection of confirmed quotes/orders. Approve whole-cart invalidation and reuse of `CANCELLED` or choose a separate state.
- Confirm the Phase 5 branch, contract ownership, lock order, public error codes, expiry/token rules, and unresolved pricing eligibility rules. Confirm frontend request/response shapes before publishing checkout.
- Keep payment timing, administrative actions and collection ledger details open where cross-phase approval is still needed. Existing ONLINE_MOCK replay, assigned-employee CASH and append-only behavior are confirmed.
