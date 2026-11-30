# API endpoint test report

Run on 30 November 2026. **26 registered versioned operations, 26 tested, 26 PASS, 0 FAIL, 0 BLOCKED.** The full Jest suite passed **98 tests in 13 suites**. Lint, build, and the static Swagger validation command passed.

## Environment and method

The suite imported the real NestJS AppModule and started an isolated HTTP test application using the production route prefix, versioning, validation, authentication guards, error filter, response envelope and Swagger builder. It applied the real TypeORM migrations to a disposable PostgreSQL database and used local Redis with a unique key namespace. It ran the existing development seeder, authenticated those accounts through HTTP, and also created disposable accounts for registration and recovery. The database and test Redis keys were cleaned up at teardown.

The suite checked registered Express methods against the served OpenAPI document, parsed static Swagger and Postman request methods and URLs. The 26 operations are spread across 17 OpenAPI paths. The Swagger UI, JSON and YAML mounts also returned 200. Swagger assets, CORS preflight, automatic HTTP handling and the test-only employee fixture route are outside the application API count.

Management negative tests exercised absent credentials, disallowed roles, invalid bodies, invalid IDs and missing targets where applicable. Snapshots covered user and employee counts, role links, active refresh records and selected target fields across rejected requests. Account and address snapshots verified that rejected changes left the original data intact. Public authentication tests checked malformed inputs and nonexistent credentials without creating account, challenge, grant or session rows. Rate counters and failed OTP attempts are expected security state updates. Some endpoints accept no path, query or request body. Input validation and missing-resource checks are inapplicable where there is no such input or target.

The complete suite used `node --env-file=.env ./node_modules/jest/bin/jest.js --runInBand --no-cache --testPathIgnorePatterns=/dist/` with loopback PostgreSQL and Redis settings. Implementation evidence is in the [database-backed HTTP suite](../src/modules/auth/auth.database.e2e.spec.ts). Postman was checked structurally against the running route inventory. Actual HTTP requests ran through Supertest.

## Endpoint results

| Method and URL | Scenario and expected result | Actual result | Status |
|---|---|---|---|
| `POST /api/v1/auth/register` | New phone → 201 with issuance envelope; duplicate → 409; mismatch → 422; missing fields → 400; sender failure → 503. | All matched. Duplicate registration produced one user and CLIENT link. Role-link failure rolled back; sender failure left a resendable account. | PASS |
| `POST /api/v1/auth/verify-otp` | Valid registration code → 201 with session; incorrect, expired, used or exhausted challenge → 422; missing fields → 400. | All matched. Concurrent verification yielded one successful consumption. Concurrent failures were capped. | PASS |
| `POST /api/v1/auth/resend-otp` | Eligible resend → 201; cooldown → 201 with remaining wait; missing phone → generic 201; invalid body → 400. | All matched. One challenge remained active after replacement; recovery resend shared the quota with forgot-password. | PASS |
| `POST /api/v1/auth/login` | Verified user with correct password → 201 with a token pair; wrong/unknown → 401; invalid body → 400; quota → 429; Redis outage → 503. | All matched, including logins for all six seeded accounts. | PASS |
| `POST /api/v1/auth/forgot-password` | Known and unknown phones → indistinguishable 201 response; invalid body → 400; quota → 429; outage → 503. | All matched; nonexistent account produced no PostgreSQL writes. | PASS |
| `POST /api/v1/auth/forgot-password/verify-otp` | Valid recovery OTP → 201 with reset grant; unknown or consumed challenge → 422; invalid body → 400. | All matched. Concurrent submissions issued one hashed grant. | PASS |
| `POST /api/v1/auth/reset-password` | Valid grant → 201 and refresh revocation; unknown/reused grant → 422; invalid body → 400. | All matched, including rollback on a simulated refresh-write failure. | PASS |
| `POST /api/v1/auth/refresh-token` | Valid refresh → 201 and rotation; invalid or reused → 401; malformed → 400. | All matched. Concurrent rotation had one winner and replay revoked only the affected family. | PASS |
| `POST /api/v1/auth/logout` | Owned token → 201; missing bearer → 401; malformed token → 400; foreign token → 201 no-op. | All matched. The selected family was revoked; foreign and unrelated families remained usable. | PASS |
| `GET /api/v1/account/me` | Eligible bearer → 200 with profile; anonymous, invalid token or ineligible account → 401. | All matched. Existing Provider ownership was visible only on the owner profile. | PASS |
| `PATCH /api/v1/account/me` | Allowed name → 200 with updated profile; invalid body or role injection → 400; anonymous → 401. | All matched. Denied mutations left the account and address snapshots intact. | PASS |
| `GET /api/v1/admin/admins` | SUPER_ADMIN → 200 with page; anonymous → 401; denied roles → 403; bad cursor/limit → 400. | All matched. Stable consecutive pages and combined literal search/status filters were verified. | PASS |
| `POST /api/v1/admin/admins` | SUPER_ADMIN → 201 with safe account view; bad input → 400; anonymous → 401; denied roles → 403; duplicate phone → 409. | All matched. Role-assignment failure rolled back user creation. | PASS |
| `GET /api/v1/admin/admins/{id}` | SUPER_ADMIN → 200; bad UUID → 400; anonymous → 401; denied roles → 403; missing ID → 404. | All matched. SUPER_ADMIN target restrictions remained in effect. | PASS |
| `PATCH /api/v1/admin/admins/{id}` | Allowed update → 200; malformed/privileged field → 400; anonymous → 401; denied roles → 403; unknown or excluded target → 404. | All matched. Suspension invalidated access and refresh tokens; reactivation required fresh login. Injected revocation failure rolled back. | PASS |
| `DELETE /api/v1/admin/admins/{id}` | Allowed target → empty 204; malformed → 400; anonymous → 401; denied roles → 403; missing or excluded target → 404. | All matched. The deleted Admin’s credentials quit working and unrelated sessions remained usable. | PASS |
| `GET /api/v1/admin/employees` | Either management role → 200 page; anonymous → 401; denied roles → 403; invalid filter/cursor → 400. | All matched. Combined search and filters paged correctly, and legacy privileged profiles stayed hidden. | PASS |
| `POST /api/v1/admin/employees` | Either management role → 201; invalid → 400; anonymous → 401; denied roles/privileged target → 403; missing user → 404; duplicate link/code → 409. | All matched. Role-assignment failure rolled back the employee profile. | PASS |
| `GET /api/v1/admin/employees/{id}` | Either management role → 200; malformed → 400; anonymous → 401; denied roles → 403; missing/hidden → 404. | All matched, including hidden privileged profiles and visible inactive ordinary profiles. | PASS |
| `PATCH /api/v1/admin/employees/{id}` | Either management role → 200; malformed/injected role → 400; anonymous → 401; denied roles → 403; missing → 404. | All matched. Job title updates conferred no administrative authority. | PASS |
| `DELETE /api/v1/admin/employees/{id}` | Either management role → empty 204; malformed → 400; anonymous → 401; denied roles → 403; missing → 404. | All matched. Soft deactivation preserved four real linked tasks and removed employee-only access. | PASS |
| `GET /api/v1/account/addresses` | Owner → 200 with an address array; anonymous → 401. | All matched. The returned records included the persisted nullable fields. | PASS |
| `POST /api/v1/account/addresses` | Owner with valid body → 201; malformed body → 400; anonymous → 401. | All matched. Creation returned the complete record, including read-only nullable fields. Concurrent defaults and rollback preserved consistency. | PASS |
| `PATCH /api/v1/account/addresses/{addressId}` | Owned address → 200; bad input/UUID → 400; anonymous → 401; missing or foreign ID → 403. | All matched. Unauthorized/malformed operations preserved the original address snapshot. | PASS |
| `DELETE /api/v1/account/addresses/{addressId}` | Owned address → 200 with data null; malformed UUID → 400; anonymous → 401; missing or foreign ID → 403. | All matched. The owned record was removed; denied requests left it intact. | PASS |
| `GET /api/v1/health` | Both dependencies ready → 200; Redis disconnected → 503 with dependency states. | Both matched. The test used real PostgreSQL and Redis connections. | PASS |

## External and deployment checks

| Scenario | Expected result | Actual result | Status |
|---|---|---|---|
| Real GREEN-API submission and handset receipt | A consenting test recipient receives a WhatsApp OTP and completes verification. | The sender was replaced in HTTP tests. No live provider request or real-user message was sent. A connected test provider instance and explicit recipient approval are needed for a live check. | BLOCKED |

The first expanded run exposed an incorrect test expectation for address creation. The running API returned all persisted fields, including read-only nullable fields. The guide, Swagger schema and test now reflect that observed shape. The final run passed the address assertions without changing the endpoint.

The results cover disposable local infrastructure. Deployment-specific Redis availability, proxy IP behavior, production capacity, and real WhatsApp delivery remain unverified.
