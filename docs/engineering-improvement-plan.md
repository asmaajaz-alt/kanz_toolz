# Kanz-Tools — Engineering Improvement Plan

## Purpose

Kanz-Tools has already been implemented and submitted. This plan is limited to improving the existing system's performance, speed, scalability, session security, database efficiency, and operational reliability.

It is **not** a request to add business features, redesign the system, or rewrite working code. The goal is to identify measurable bottlenecks and fix only those that provide a real benefit without changing approved behavior.

The current implementation is the baseline. Every proposed change must be justified by repository evidence and, where relevant, measurements.

## Project guardrails

- Preserve the existing NestJS modular monolith.
- Preserve the current `/api/v1` API contract and response/error format.
- Preserve roles: `CLIENT`, `EMPLOYEE`, `ADMIN`, `SUPER_ADMIN`. Owner/provider capabilities remain attached to users; do not create a provider login role.
- Preserve SYP money handling and exact decimal arithmetic.
- Preserve customer selection of physical units and mandatory company-mediated delivery.
- Preserve the approved order lifecycle, pricing, 15% rental-only commission, insurance, payment, return inspection, settlement, and payout rules.
- Do not add cancellation flows, `IN_RENTAL` transitions, discounts, late fees, damage claims/compensation, extensions, or other unapproved business behavior.
- Preserve idempotency, transaction boundaries, concurrency constraints, append-only financial/history records, and authorization/ownership checks.
- Current migrations are the database-schema reference. Do not assume the entities alone prove a database change has been applied.
- Do not modify CI/CD workflows; verify their current state only in the final phase.
- Do not run Docker/PostgreSQL/Redis, migrations, or infrastructure-dependent tests on a machine that does not have the required services or explicit authorization.

## Required workflow

Review → Analyze → Plan → Approval → Implement → Test → Verify.

Do not implement the whole plan in one pass. Complete one phase at a time. At the end of each audit phase, stop and wait for approval. Keep changes small and independently reviewable.

---

# Phase 0 — Baseline Audit (Read-only)

### Prompt to Copilot

Act as a senior NestJS performance and reliability engineer.

Audit the current Kanz-Tools repository without changing any files.

Focus on the existing implementation, not generic recommendations. Inspect only relevant code paths and trace important operations through controller, service, repository/query, database constraints, Redis, and background processing where applicable.

Assess these areas:

1. **Runtime performance**
   - Slow or duplicated service work.
   - N+1 queries and unnecessary joins.
   - Over-fetching and large response serialization.
   - Sequential independent I/O that could safely be parallelized.
   - Expensive synchronous work inside request handlers.
   - Event-loop blocking or CPU-heavy work.

2. **Database efficiency**
   - Queries used by high-traffic list/detail/dashboard endpoints.
   - Missing or redundant indexes supported by actual query predicates and ordering.
   - Inefficient pagination or unstable ordering.
   - Transaction scope and lock duration.
   - Connection-pool and timeout configuration.
   - Query patterns that may cause contention.

3. **Caching**
   - Whether Redis is used effectively for safe read-heavy data.
   - Repeated expensive reads that are candidates for caching.
   - Existing cache invalidation behavior and stale-data risks.
   - Do not recommend caching user-specific or financial data without a rigorous safety case.

4. **Session and authentication security**
   - Access/refresh token lifecycle and rotation.
   - Refresh-token reuse detection and session revocation, if implemented.
   - Logout and password/account-change revocation behavior.
   - Redis/session checks and their latency/reliability implications.
   - OTP storage, expiry, attempt limits, resend controls, and rate limiting.
   - Authorization and ownership checks must remain intact.

5. **Background processing and reliability**
   - Existing outbox and asynchronous notification flows.
   - Retry, idempotency, duplicate processing, and failure handling.
   - Whether slow external operations unnecessarily delay API responses.
   - Do not introduce a new queue system or worker architecture by default.

6. **Observability and health**
   - Existing logs, request correlation, health checks, slow-query visibility, and useful metrics.
   - Identify blind spots that prevent reliable diagnosis.

7. **Testing**
   - Existing performance, query-count, concurrency, session, and security tests.
   - Identify critical missing tests based on actual code paths.

8. **CI/CD verification readiness**
   - Inspect current workflow files and identify what evidence should be checked in the final phase.
   - Do not edit workflows or attempt to repair them.

### Required output

Create `docs/engineering/00-baseline-audit.md` only if that location does not overwrite existing work; otherwise provide the report in the Copilot response and ask before creating a file.

Include:
- Confirmed issues with exact file paths and symbols/line numbers.
- Potential risks clearly separated from confirmed defects.
- Baseline measurements that can actually be collected in the current environment.
- For every measurement not possible locally, state the required environment and exact command/test needed.
- Ranked recommendations by expected impact, effort, and regression risk.
- Explicitly identify items that should **not** be changed because the risk or complexity exceeds the benefit.

Do not modify code, dependencies, migrations, configuration, docs, or workflows. Stop and wait for approval.

---

# Phase 1 — Performance Measurement and Hot-Path Optimization

### Prompt to Copilot

Using the approved Phase 0 findings, propose and then implement only the highest-value performance improvements.

Prioritize:
- Reducing duplicate database queries.
- Fixing confirmed N+1 patterns.
- Selecting only required columns.
- Improving query predicates and ordering.
- Avoiding repeated computation within a request.
- Reducing unnecessary serialization or payload size without changing response contracts.
- Safely parallelizing independent I/O only when transaction and consistency semantics are unchanged.
- Reducing lock duration while preserving transaction correctness.
- Avoiding event-loop blocking.

For each candidate:
1. Show the current code path and why it is inefficient.
2. Provide a baseline measurement or explain why one cannot be collected.
3. Explain the proposed minimal change.
4. Identify correctness and regression risks.
5. Wait for approval before editing.

After approval:
- Change only the approved paths.
- Add or update focused tests.
- Measure before and after under comparable conditions.
- Do not claim an improvement without evidence.
- Do not change business behavior, API contracts, or database schema in this phase.

---

# Phase 2 — Database and Concurrency Efficiency

### Prompt to Copilot

Audit and improve database performance using the actual TypeORM queries and current migrations.

Focus on:
- Query plans for confirmed hot queries.
- Index usefulness against actual WHERE, JOIN, and ORDER BY clauses.
- Redundant reads and writes.
- Pagination stability and efficiency.
- Transaction duration and lock scope.
- Connection-pool sizing and timeout configuration.
- Contention and safe concurrent access.

Rules:
- Do not add indexes based only on column names or intuition.
- Do not remove indexes without evidence that they are unused and safe to remove.
- Do not weaken foreign keys, unique constraints, exclusion constraints, checks, triggers, or transaction guarantees.
- Do not alter financial precision or money calculations.
- Do not change migrations or schema without a separate proposal and explicit approval.
- Do not run migrations against any database as part of this phase.

For any proposed index or schema change, provide:
- The exact query it supports.
- Existing indexes considered.
- Expected benefit and write/storage cost.
- Migration and rollback plan.
- Required `EXPLAIN (ANALYZE, BUFFERS)` evidence.

Use the PostgreSQL-enabled development machine/environment for database-dependent measurements. If unavailable, prepare the exact commands and mark the measurement as pending.

### Required concurrency and database-contention scenarios

Build a repeatable test plan from the actual implemented endpoints and schema. Run it only in an isolated test environment, never against production.

1. **Same physical unit, overlapping rental window**
   - Start two or more independent checkout attempts for the same displayed physical unit and overlapping time range at nearly the same time.
   - Verify from persisted database state that no overlapping active unit blocks are created and no more than one checkout succeeds.
   - Verify the losing request receives the existing appropriate conflict/unavailable response; do not invent a new response contract.
   - Inspect the existing PostgreSQL exclusion constraint and transaction behavior first. Do not add application locks or `SELECT FOR UPDATE` automatically if the existing constraint already guarantees correctness.
2. **Different physical units**
   - Run concurrent checkout attempts for different available units.
   - Verify they can proceed independently and are not unnecessarily serialized by broad locks or long transactions.
3. **Duplicate/retried operations**
   - Send concurrent retries with the same idempotency key for the same supported operation.
   - Verify exactly one logical business result and no duplicated payment, order, block, ledger, or payout side effects.
4. **Database contention**
   - Exercise representative read-heavy and write-heavy endpoints concurrently.
   - Observe query latency, lock waits, deadlocks, transaction duration, connection-pool saturation, timeouts, and database CPU/IO where available.
5. **Index validation**
   - For each proposed index, capture the real query and compare `EXPLAIN (ANALYZE, BUFFERS)` before/after on representative data.
   - Check read improvement against added write cost, index size, and maintenance overhead. Do not retain an index solely because a planner mentions it in one test.

### Locking decision rule

Choose the narrowest mechanism that actually protects the invariant:
- Prefer existing database constraints and atomic transactions when they already enforce correctness.
- Use row-level locking (for example, `SELECT ... FOR UPDATE`) only when the invariant cannot be safely enforced by the existing constraints/atomic write pattern and a concrete race is demonstrated.
- Never use a process-local mutex as the correctness mechanism in a multi-instance deployment.
- Keep locks and transactions as short as possible; define and test a consistent lock order where multiple rows must be locked.
- A queue is not a substitute for database concurrency control and must not be used to serialize bookings as the only protection.

Do not run migrations or modify schema as part of these tests. Any required schema/constraint change needs a separate proposal, impact analysis, migration/rollback plan, and explicit approval.

Stop for approval before changes.

---

# Phase 3 — Redis and Caching Safety

### Prompt to Copilot

Review existing Redis usage and identify safe opportunities to reduce repeated reads.

Consider caching only stable, read-heavy data that is genuinely expensive to compute or fetch, such as public catalog/category/package data, only if those resources exist in the current implementation.

For each cache candidate, specify:
- Exact endpoint/service and source query.
- Cache key and dimensions.
- TTL and rationale.
- Invalidation events on every relevant write path.
- Behavior on Redis outage.
- Stampede protection only if justified.
- Tests proving invalidation and preventing stale results.

Never cache:
- Payment or payout state.
- Balances, settlements, or financial calculations.
- User-specific private data by default.
- Authorization decisions or ownership checks.
- Data whose stale value could permit an unavailable unit to be rented.

Do not add caching merely to claim Redis usage. Do not introduce a new caching library without approval.

Implement only approved candidates and demonstrate hit/miss behavior and before/after latency where possible.

---

# Phase 4 — Session Security and Authentication Reliability

### Prompt to Copilot

Audit the existing authentication/session implementation and improve only confirmed weaknesses without changing the user-facing authentication flow or established API contract.

Inspect:
- Access-token lifetime and validation.
- Refresh-token storage and rotation.
- Refresh-token reuse detection.
- Session-family revocation.
- Logout behavior.
- Revocation after password change, account deactivation, or other existing security-sensitive events.
- OTP hashing, expiry, attempt limits, resend cooldown, and rate limits.
- Redis availability/failure behavior for revocation checks.
- Concurrent refresh requests and token-rotation races.
- Sensitive-data handling in logs and error responses.

Preserve the existing authentication model and roles.

For each finding:
- Trace the real code path.
- State the attack or failure scenario.
- Identify existing protections.
- Propose the smallest fix.
- Add a focused regression/security test.

Do not shorten or lengthen token lifetimes, change token formats, add device-management features, or change authentication endpoints without explicit approval.

Do not weaken security to reduce latency. If Redis checks or token validation add measurable latency, optimize them without creating a revocation bypass.

Stop for approval before implementation.

---

# Phase 5 — Background Work and External Integration Reliability

### Prompt to Copilot

Review existing asynchronous work, outbox processing, notifications, FCM, and external-service calls.

Determine whether:
- Request handlers wait unnecessarily for non-critical external work.
- Outbox events can be lost, duplicated, or processed out of order.
- Retry behavior is bounded and safe.
- Duplicate processing is idempotent.
- Failed events are observable and recoverable.
- Timeouts prevent external providers from hanging requests.
- Shutdown behavior can interrupt important work.

Do not introduce BullMQ, Kafka, new queues, or a separate worker process unless the current architecture has a demonstrated need and the user approves it.

Preserve transactional consistency: a committed business action must not silently lose its required follow-up event, and a rolled-back action must not publish a completed event.

### Queue / worker decision gate

Do not add a queue because the application is expected to receive high traffic. First measure the current outbox/worker design and identify a specific bottleneck or reliability gap.

If a queue or separate worker is proposed, provide:
- The exact task(s) moved out of the request path and why they are safe to run asynchronously.
- Expected throughput, concurrency, latency target, and resource cost.
- Delivery semantics (at-least-once or other), idempotency strategy, retry/backoff limits, timeout, and poison-message recovery.
- Ordering requirements and how they are preserved where required.
- Backpressure and queue-depth monitoring, worker concurrency limits, graceful shutdown, and recovery after restart.
- How the design behaves when Redis or an external provider is unavailable.
- Why the existing outbox mechanism is insufficient, and the smallest viable alternative.
- Deployment and operational impact. Do not add infrastructure or dependencies without explicit approval.

A queue must never be the only protection against duplicate checkout, overlapping unit bookings, or duplicate financial effects. Those invariants remain protected by database constraints, transactions, and idempotency.

Implement only approved reliability fixes. Add tests for retries, duplicate delivery, failure recovery, and transaction/outbox behavior where applicable.

---

# Phase 6 — Test Quality for Performance, Security, and Reliability

### Prompt to Copilot

Review the tests relevant to the approved improvements and add focused tests that prove behavior.

Prioritize:
- Query-count tests for confirmed N+1/list-endpoint issues.
- Concurrency tests for unit availability and checkout invariants.
- Idempotency and retry tests for existing financial or outbox operations.
- Refresh-token rotation and reuse/revocation tests.
- OTP and rate-limit tests.
- Cache invalidation tests, only if caching is implemented.
- Regression tests proving existing business workflows and API responses remain unchanged.

Use the project's existing test tools and conventions.

Do not chase coverage percentages by adding low-value tests. Do not weaken assertions. Tests should verify state, ownership, amounts, and side effects where relevant — not only HTTP status codes.

Run only tests supported by the current environment. If PostgreSQL/Redis/Docker is unavailable, clearly list the tests to run on the other development machine and provide exact commands.

### Required load and stress-test matrix

Prepare and run these tests in an isolated environment with production-like configuration and representative test data. Never direct stress tests at production. Start with a controlled baseline (for example, 100 concurrent virtual users/requests where appropriate), then increase load in measured steps only while the test environment remains healthy. The number is a test starting point, not a production capacity claim.

| Scenario | What to verify |
|---|---|
| Public catalog/list/detail traffic | Throughput, p50/p95/p99 latency, error rate, query count, pagination stability, and database load |
| Concurrent checkouts for different units | Independent requests are not unnecessarily serialized; all persisted orders/blocks are valid |
| Concurrent checkout for the same unit and overlapping period | At most one conflicting reservation succeeds; no overlapping active unit blocks persist |
| Concurrent retries of one idempotent operation | One logical result; no duplicated financial or business side effects |
| Payment confirmation/retry paths already supported | Idempotent outcome and consistent persisted payment/order state |
| Login and OTP endpoints | Latency, rate-limit behavior, resource use, and no bypass under concurrent requests |
| Concurrent refresh-token requests | Rotation/reuse protections remain correct; no unintended session or token state |
| Outbox/notification processing | Bounded backlog, safe retries, duplicate handling, recovery after provider failure/restart |
| Redis unavailable or slow | Correct documented fallback/failure behavior; no security or data-integrity bypass |
| Sustained traffic (soak test) | No unbounded memory growth, connection leaks, steadily growing queue/outbox backlog, or latency degradation |

For every run, record:
- Test environment (CPU, memory, runtime version, database/Redis versions and configuration).
- Workload shape, concurrency, duration, ramp-up, and request mix.
- Throughput (requests/second), p50/p95/p99 latency, error rate, and timeout rate.
- Database query latency/count, active connections, pool wait time, lock waits/deadlocks, and slow queries where observable.
- Redis latency/availability and outbox/queue depth and processing delay where applicable.
- Whether the run completed successfully and any resource saturation observed.

Use repeated comparable runs and report actual measurements. Do not extrapolate a production capacity number from a single local run. If the environment cannot support a meaningful run, provide the exact test script/commands and mark it `NOT RUN` pending the PostgreSQL/Redis-enabled machine.

### Load-test safety

- Use a dedicated test database and test accounts/data.
- Never use real customer, payment, or production data.
- Set explicit request-rate, duration, and resource limits.
- Stop automatically or manually if the environment becomes unhealthy.
- Do not install a new load-testing platform or dependency without approval; prefer existing project tooling, or propose a lightweight option first.

---

# Phase 7 — Final Verification, Metrics, and CI/CD Check (No CI/CD Changes)

### Prompt to Copilot

Perform a final verification of the approved improvements.

**CI/CD is already fixed. Do not edit, rename, delete, or rewrite any CI/CD workflow or related configuration. Verify only.**

Check:
1. Relevant unit tests.
2. Relevant integration and end-to-end tests, where infrastructure is available.
3. TypeScript type checking.
4. Lint and formatting checks.
5. Build.
6. Existing API/contract validation.
7. Existing CI workflows and their latest available GitHub status, if repository access permits.
8. Security checks already configured in the project.
9. Migration consistency without executing migrations.
10. `git diff --check` and changed-file scope.

For performance:
- Re-run the same approved baseline and load/concurrency scenarios under comparable conditions.
- Compare before/after p50, p95, p99, throughput, error rate, timeout rate, and query count where those metrics can be collected.
- Include the same-unit race test and confirm database state, not only HTTP responses.
- Report connection-pool waits, lock waits/deadlocks, database resource use, and outbox/queue backlog where observable.
- Record machine/runtime/database conditions, workload shape, concurrency, and duration so results are comparable.
- Do not fabricate numbers, claim a production capacity, or claim an improvement based on a single unrepeatable run.

For each check, report:
- PASS / FAIL / NOT RUN.
- Exact command or workflow.
- Actual result.
- Reason if not run.
- Follow-up action, if any.

Inspect the Git diff and confirm no unapproved business behavior, API contract, database schema, or CI/CD workflow changed.

Create `docs/engineering/99-improvement-results.md` only after approval. Include:
- Confirmed issues addressed.
- Files changed and why.
- Before/after measurements with test conditions.
- Tests and checks passed/failed/not run.
- CI/CD verification result (without changes).
- Remaining risks and items requiring the PostgreSQL/Redis-enabled environment.

Do not create examiner questions, demo scripts, or presentation material.

---

## Definition of Success

The work is successful only when:
- Existing Kanz-Tools business behavior remains unchanged.
- Every change is tied to a confirmed issue or measured bottleneck.
- Performance improvements are supported by comparable before/after evidence.
- Database integrity, transactions, idempotency, and concurrency guarantees remain intact.
- Session security and authorization are not weakened.
- Tests prove the changed behavior and important regressions are covered.
- CI/CD is verified without being modified.
- Unavailable infrastructure checks are honestly marked `NOT RUN`, not reported as passed.
- The final diff contains only approved, relevant changes.

**Do not try to complete every phase if the audit finds no meaningful issue. A justified “no change needed” is better than unnecessary complexity.**
