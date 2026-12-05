# Kanz-Tools — Copilot Project Instructions

## Mission

Kanz-Tools has already been implemented and submitted. Your job is to improve its engineering quality where evidence shows a real need, especially runtime performance, response speed, database efficiency, scalability, session security, and reliability.

This is an optimization and hardening effort — **not a redesign, feature-development project, or business-rule change**.

Explain findings and decisions to the user in Arabic. Keep code, identifiers, commit messages, and technical documentation in English.

## Source of Truth

Before proposing or changing anything, inspect the current repository. The implementation and approved project documentation are authoritative.

Use this order when resolving conflicts:
1. Explicitly approved business and technical decisions in the repository.
2. Current database migrations for the actual database schema.
3. Current entities, DTOs, controllers, services, guards, interceptors, and tests.
4. Existing API documentation, which must be checked against implementation.

Do not import assumptions from generic rental-marketplace templates or from unrelated prompt packs.

## Kanz-Tools Domain Rules — Must Not Change

Preserve the existing Kanz-Tools behavior. In particular:

- The application is a NestJS modular monolith; do not introduce microservices or Kafka.
- Roles are `CLIENT`, `EMPLOYEE`, `ADMIN`, and `SUPER_ADMIN`. Provider/owner capabilities belong to users; do not create a separate provider login role or provider account model.
- The API uses the existing `/api/v1` prefix and current response/error envelope. Do not silently change the public API contract.
- Currency is SYP.
- Customers select the displayed physical units; do not introduce automatic allocation that changes this behavior.
- Company-mediated delivery remains mandatory.
- The established order lifecycle and transition rules must remain unchanged. Do not add cancellation or `IN_RENTAL` application workflows.
- Rental pricing remains based on the existing server-side unit rental price and elapsed 24-hour billing rule (ceil, minimum one day).
- The platform commission remains 15% of rental amount only. Do not apply it to insurance, delivery, or technician charges.
- Insurance remains per physical unit and follows the approved inspection/refund decision.
- Do not introduce discounts, late fees, damage-compensation claims, extensions, provider booking flows, or other unapproved business features.
- Existing payment, payout, settlement, review, notification, and ownership rules must be preserved.
- Financial records and historical business records must not be rewritten or made mutable contrary to the current design.

These examples are guardrails, not a substitute for inspecting the complete approved rules in the repository.

## Non-Negotiable Engineering Rules

1. **Audit before editing.** Start with evidence: file paths, symbols, tests, SQL, query plans, and measured timings.
2. Follow: Review → Analyze → Plan → Approval → Implement → Test → Verify.
3. Do not make broad changes. Make the smallest safe change that solves a demonstrated problem.
4. Do not invent business rules, fields, endpoints, permissions, states, or integrations.
5. Do not change API paths, methods, request/response contracts, status codes, or authorization behavior without explicit approval.
6. Do not modify migrations, entities, database schema, or production data merely to improve a benchmark. Propose schema changes separately with impact and rollback analysis.
7. Do not add infrastructure, libraries, queues, workers, caches, patterns, or abstractions unless a measured or clearly demonstrated need justifies them.
8. No microservices, Kafka, or wholesale architecture replacement.
9. Preserve modular boundaries. Avoid cross-module repository/entity access; use existing public module interfaces.
10. Keep money calculations exact. Never introduce floating-point arithmetic for financial values.
11. Preserve transaction boundaries, idempotency, append-only/history semantics, and concurrency protections.
12. Never weaken authentication, authorization, ownership checks, validation, rate limits, or audit logging to improve speed.
13. Never cache user-specific, authorization-sensitive, payment, payout, balance, insurance, or other money-moving data unless a reviewed design proves it safe.
14. Cache invalidation must be explicit and tested. A stale-cache risk is a correctness defect.
15. Do not log passwords, OTPs, access/refresh tokens, secrets, or sensitive personal data.
16. Do not use `any`, unsafe SQL concatenation, or production `console.log`.
17. Do not claim a performance improvement without before/after measurements under comparable conditions.
18. Do not claim a security property is verified without a test or inspectable configuration.
19. Do not install global packages or unnecessary dependencies.
20. Do not run Docker, PostgreSQL, Redis, migrations, destructive scripts, or load tests requiring local infrastructure on this machine unless the user explicitly authorizes it. If infrastructure is unavailable, prepare the test and clearly mark it as not run; it can be executed on the machine that has the required services.
21. Never use `git reset --hard`, force-push, delete branches, or discard user changes.
22. Do not modify CI/CD workflows. They have already been fixed. Verify them only in the final verification phase.
23. Treat high concurrency as a correctness and capacity concern, not just a speed benchmark. Explicitly test simultaneous attempts to book the same physical unit, concurrent retries/idempotency, database contention, token refresh races, and outbox processing.
24. Do not add locks, indexes, queues, or workers by intuition. Inspect actual queries, constraints, transactions, and measured bottlenecks first. Existing database constraints may already provide the required race protection.
25. Never rely on an in-process mutex or a queue alone to protect booking or financial invariants in a multi-instance deployment. Preserve database-level integrity and idempotency.
26. Run load/stress tests only in an isolated environment with bounded workload and test data; never against production. Report p50/p95/p99, throughput, error/timeout rates, connection-pool waits, lock waits, and resource conditions where available.

## Working Protocol

For each phase:
- First inspect only the relevant files and dependencies; do not read the entire repository without a reason.
- Produce findings with exact paths and evidence.
- Separate confirmed defects, potential risks, and optional improvements.
- Estimate impact, implementation effort, regression risk, and required test environment.
- For concurrency-sensitive flows, trace the database constraints and transaction boundaries before recommending locks or queues.
- Include a bounded load/concurrency test plan for same-unit checkout races, different-unit checkouts, idempotent retries, authentication/refresh races, and outbox processing.
- Recommend the smallest useful plan.
- Stop and wait for approval before implementation.
- After approval, implement one focused change at a time.
- Run the safest relevant checks available in the current environment.
- Report what ran, what passed, what could not run, and why.

At the end of each implementation task, provide:
`Finding | Change | Evidence | Before/after metric | Tests | Remaining risk`

Do not create committee/examiner questions, demo scripts, grading speeches, or unrelated submission material unless explicitly requested.
