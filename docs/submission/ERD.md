# ERD source index

Render these Mermaid files with any Mermaid ER renderer. They are source, not images.

| File | Contents |
|---|---|
| `erd.mmd` | All current business relationships |
| `erd-identity.mmd` | Users, roles, sessions, employees, addresses |
| `erd-catalog.mmd` | Catalog, physical units, publication |
| `erd-orders.mmd` | Packages, cart, quotes, orders, reservations |
| `erd-fulfillment.mmd` | Delivery, returns, inspections, technicians |
| `erd-finance.mmd` | Payments, insurance, payouts, reviews, notifications, logs |

The `providers` table was dropped. Category and product request tables were dropped when `publication_requests` was added. Owner identity is `users.id`.

These columns are scalar references without a foreign key to the target row:

- `activity_logs.entity_id` points at an order, payment, payout, publication request, or review by `entity_type`.
- `notifications.reference_id` points at an order, payment, or payout by `reference_type`.
- `order_status_history.changed_by` can be null for automatic closure.

`fcm_device_tokens` and `activity_logs` exist in migration `195`. That migration is registered and has not been applied to a live database in this work.
