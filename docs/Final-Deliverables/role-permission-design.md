# Role and permission design

Kanz-Tools stores role assignments in PostgreSQL and combines endpoint grants with resource-level checks. A user can hold multiple roles. Roles contribute grants through explicit rows, with no role hierarchy or automatic administrator bypass.

![Roles and authorization flow](diagrams/role-permission-design.png)

The [editable Graphviz source](diagrams/role-permission-design.dot) renders with `dot -Tpng -Gdpi=144 docs/diagrams/role-permission-design.dot -o docs/diagrams/role-permission-design.png`.

## Roles and effective access

Paths below are relative to `/api/v1`.

| Actor | Effective access and scope |
| --- | --- |
| Public | Explicit `@Public()` handlers include authentication entry points, catalog, public unit reviews, and the public media endpoint subject to listing checks. |
| `CLIENT` | Own cart, quotes, checkout, orders, mock payment confirmation, reviews and owner dashboard. Can submit publication requests and manage owned units. A unit owner is represented by `units.owner_user_id`. |
| `EMPLOYEE` | Active linked employee profile required to receive the role at request time. Assigned task reads require `employee.task.read`. Delivery workflow, return custody and insurance settlement require `employee.task.update`. Condition report creation and reads require `condition_report.create` and `condition_report.read` respectively. Technician actions check visit assignment and operational eligibility. |
| `ADMIN` | Operational administration includes unit administration, delivery assignment/zones, return custody administration, technician administration and payouts. Condition report reads also require `condition_report.read`. Under `/admin/employee-accounts`, creation additionally requires `admin.employees.manage`. |
| `SUPER_ADMIN` | `/super-admin/admins` is role-gated. The separate `/admin/admins` family requires both `SUPER_ADMIN` and `admin.accounts.manage`. |
| Shared access | `ADMIN` and `SUPER_ADMIN` share category, product, variant and package administration, publication review, statistics and activity. Both can use `/admin/employees` with `admin.employees.manage`. Media upload also allows `CLIENT`. Notifications allow all four roles with per-user scoping. |

Controller evidence includes [delivery tasks](../src/modules/delivery/delivery-tasks.controller.ts), [technician visits](../src/modules/technicians/technician-visits.controller.ts), [condition reports](../src/modules/condition-reports/condition-reports.controller.ts), [employee accounts](../src/modules/employees/employees.controller.ts), [super-admin accounts](../src/modules/admin/admin-accounts.controller.ts), [management decorators](../src/modules/admin/admin.swagger.ts) and [notifications](../src/modules/notifications/notifications.controller.ts).

## Storage and administration

`users` join to `roles` through `user_roles`. `role_permissions` maps roles to rows in `permissions`. The migrations seed named roles and grants. Registration creates a client assignment, while staff provisioning and the bootstrap script establish staff accounts. The employee profile is linked through `employees.user_id`. See the [schema](../src/database/migrations/initial-schema.sql.ts), [initial grants](../src/database/migrations/1790000000000-phase2-auth-integrity.ts), [staff grants](../src/database/migrations/1790000002000-auth-authorization.ts), [condition-report grants](../src/database/migrations/1860000000000-condition-inspection-evidence.ts) and [bootstrap](../src/database/bootstrap-super-admin.ts).

The seeded permissions are broader than the active decorator checks. For example, `CLIENT` receives account and address grants, while the [account controller](../src/modules/auth/auth.controller.ts) authenticates those account endpoints and derives the caller from the principal. The historical `provider.activate` grant was removed. The current schema also seeds `super_admin.admins.manage`, while the two admin-account route families use the distinct checks shown above.

## Enforcement and client behavior

The [global guard order](../src/app.module.ts) is JWT, roles, permissions. `@Public()` skips JWT authentication. The [JWT strategy](../src/modules/auth/auth.strategy.ts) checks token signature, expiry, claim shape and account eligibility, then supplies current grants from one SQL query. Method metadata takes precedence over controller metadata. The [guards](../src/modules/auth/auth.guards.ts) accept any listed role and require every listed permission when those checks apply.

Services constrain resources to the caller, active employee assignment or eligible state. For example, a notification read looks up both notification ID and user ID. Authentication failures yield HTTP 401 and failed role or permission checks yield 403. Resource scope can yield 403 or 404 depending on the operation. [Notification scope](../src/modules/notifications/notifications.service.ts) · [Exception mapping](../src/common/filters/all-exceptions.filter.ts)

The [frontend handoff](PHASE-10-FRONTEND.md) specifies bearer authentication and role-specific endpoints. React route guards, UI visibility logic and token storage cannot be verified from this backend checkout.
