# Kanz Tools working API

This guide covers the 26 registered HTTP API operations verified with the production NestJS module wiring, disposable PostgreSQL, and an isolated Redis key namespace. The HTTP tests replaced the WhatsApp sender. They verified application handling and OTP flows with the replacement sender. Live GREEN-API delivery remains unverified.

## Connection and response conventions

- Local origin is `http://localhost:3000` by default. Use the deployed origin when integrating another environment. The versioned API prefix is `/api/v1`.
- Send `Accept: application/json`. Send `Content-Type: application/json` for JSON bodies. Protected operations require `Authorization: Bearer <ACCESS_TOKEN>`. Send refresh and reset credentials in the documented JSON fields.
- JSON body fields outside the endpoint DTO are rejected. Successful JSON responses have a `data` envelope. A management DELETE returns an empty 204 body. Address DELETE returns JSON with `data: null`.
- Error responses use the following shape. DTO validation sends a details array. Other errors may return null or structured details. String exceptions often use a generic code such as `NOT_FOUND` and a specific message such as `ADMIN_NOT_FOUND`. Unexpected server errors use HTTP 500 and `INTERNAL_ERROR`.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The supplied data is invalid",
    "details": ["fullName must be a string"]
  }
}
```

- CORS uses the deployment’s exact comma-separated `CORS_ORIGINS` allowlist. An empty allowlist disables cross-origin access. The local example is `http://localhost:5173`. It allows GET, POST, PATCH, PUT, DELETE, OPTIONS and the headers Content-Type, Authorization, Accept. Preflight max age defaults to 600 seconds. Use bearer headers with browser credentials disabled.
- Swagger UI is served at `/docs`. Raw OpenAPI is at `/docs-json` and `/docs-yaml`. These documentation mounts and their assets are separate from the versioned API count.

## Roles and session rules

| Operations | Anonymous | CLIENT | EMPLOYEE | ADMIN | SUPER_ADMIN |
|---|---|---|---|---|---|
| Public authentication routes and health | Allowed | Allowed | Allowed | Allowed | Allowed |
| Logout, current account and own addresses | Denied | Allowed | Allowed | Allowed | Allowed |
| Admin account collection and item routes | Denied | Denied | Denied | Denied | Requires admin.accounts.manage |
| Employee collection and item routes | Denied | Denied | Denied | Requires admin.employees.manage | Requires admin.employees.manage |

Protected requests require an active, verified account and a valid access JWT. Authorization uses current PostgreSQL grants. Inactive employees lose employee-only access. Employee job titles grant no permissions. The API has no ordinary route for role assignment or SUPER_ADMIN provisioning.

Access JWTs default to 900 seconds. Refresh tokens default to 604800 seconds and rotate on use. Use the response TTLs as authoritative. Serialize refresh requests in the client and replace the token pair together. Suspension or deletion through the Admin management API invalidates old access and refresh credentials. Reactivation requires fresh login.

WhatsApp OTPs are single-use, purpose-bound, expire after 300 seconds, and allow five failed attempts per challenge. Default issuance cooldown is 60 seconds. A reset grant is a separate credential, valid for 300 seconds. Follow the returned `resendAvailableIn` where applicable.

| Default rate window | Per phone | Per source | Window |
|---|---:|---:|---|
| Login | 10 | 100 | 15 minutes |
| OTP issue | 5 | 100 | 60 minutes |
| OTP verify | 20 | 200 | 15 minutes |
| Final reset | — | 60 | 15 minutes |

OTP counters are purpose-scoped. Registration and registration resend share the registration issuance budget. Forgot-password and recovery resend share the recovery issuance budget. The source is the Express request IP. Deployments can override the limits. Rate checks fail closed when Redis is unavailable.

## Using the examples

The examples use POSIX shell syntax and a local origin. Replace angle-bracket placeholders with local test values. Use the appropriate bearer for each management request. Unless an endpoint lists query parameters, the frontend should omit them. Unless an endpoint lists a path identifier, its path has no parameters.

For Postman, import the [working collection](./Kanz-Tools-Auth.postman_collection.json) and select a private test environment. Set `baseUrl`, `phone`, and `password` there. Set `loginRole` to `ADMIN` or `SUPER_ADMIN` when logging in for management requests. The Login request stores the bearer in the matching environment variable. Use `account` for ordinary login. Verify and refresh requests write the ordinary session variables. Keep credentials and captured tokens in local test values, and avoid exporting populated environments.

For a management list, start without a cursor. Pass `data.nextCursor` back unchanged with the same search and filters. A null cursor ends the list. Restart pagination when filters change. When testing the next page in Postman, add `cursor` to the existing query string.

## Authentication

### Register

**POST `/api/v1/auth/register`** · Public. No bearer required.

`phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit. `fullName` is a string of 2–150 characters. `password` and `passwordConfirmation` are required strings, at least 12 characters and at most 72 UTF-8 bytes, and must match.

Phone must be unused. The account is created unverified with `CLIENT`. If delivery fails after account creation, use registration resend for that phone.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/register' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"phone":"<PHONE>","fullName":"Test User","password":"<PASSWORD>","passwordConfirmation":"<PASSWORD>"}'
```

**Success 201**

```json
{
  "data": {
    "message": "OTP sent successfully",
    "expiresIn": 300,
    "resendAvailableIn": 60
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 409 `PHONE_ALREADY_REGISTERED` for an existing phone.
- 422 `PASSWORD_MISMATCH` if confirmation differs.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.
- 503 `OTP_DELIVERY_FAILED` on provider failure or `SERVICE_UNAVAILABLE` for missing role configuration.

### Verify registration OTP

**POST `/api/v1/auth/verify-otp`** · Public. No bearer required.

`phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit. `otp` is a required six-digit string.

Requires an active account and an unconsumed registration-purpose challenge. Success verifies the phone, consumes the code and issues a session.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/verify-otp' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"phone":"<PHONE>","otp":"<OTP>"}'
```

**Success 201**

```json
{
  "data": {
    "accessToken": "<ACCESS_TOKEN>",
    "refreshToken": "<REFRESH_TOKEN>",
    "expiresIn": 900,
    "refreshExpiresIn": 604800
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 422 `OTP_INVALID` for missing, incorrect, used, or ineligible challenges, `OTP_EXPIRED` for expiry, or `OTP_ATTEMPTS_EXCEEDED` for exhausted attempts.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.
- 503 `SERVICE_UNAVAILABLE` with message `ROLE_CONFIGURATION_MISSING` if a required role is absent.

### Resend OTP

**POST `/api/v1/auth/resend-otp`** · Public. No bearer required.

`phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit. `purpose` is required and accepts `REGISTER` or `PASSWORD_RESET`.

`REGISTER` submits a fresh code for an active account when cooldown permits. During cooldown, `message` is `OTP resend cooldown active` and `resendAvailableIn` is the remaining seconds. An ineligible registration phone gets the generic message and `0`. Recovery-purpose resend uses the same behavior and generic response as forgot-password.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/resend-otp' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"phone":"<PHONE>","purpose":"REGISTER"}'
```

**Success 201**

```json
{
  "data": {
    "message": "OTP sent successfully",
    "expiresIn": 300,
    "resendAvailableIn": 60
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.
- 503 `OTP_DELIVERY_FAILED` or `SERVICE_UNAVAILABLE` when registration delivery fails.

### Log in

**POST `/api/v1/auth/login`** · Public. No bearer required.

`phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit. `password` is a required string of 1–72 characters.

Requires a correct current password, verified phone, and active account.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/login' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"phone":"<PHONE>","password":"<PASSWORD>"}'
```

**Success 201**

```json
{
  "data": {
    "accessToken": "<ACCESS_TOKEN>",
    "refreshToken": "<REFRESH_TOKEN>",
    "expiresIn": 900,
    "refreshExpiresIn": 604800
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `INVALID_CREDENTIALS` for unknown phone or wrong password.
- 403 `PHONE_NOT_VERIFIED` or `ACCOUNT_DISABLED` for a matched password on an ineligible account.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.
- 503 `SERVICE_UNAVAILABLE` with message `ROLE_CONFIGURATION_MISSING` if a required role is absent.

### Request password recovery OTP

**POST `/api/v1/auth/forgot-password`** · Public. No bearer required.

`phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit.

May send a recovery OTP for an active account when cooldown permits. The generic response also covers an unknown phone, blocked resend, or provider failure. It does not confirm delivery.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/forgot-password' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"phone":"<PHONE>"}'
```

**Success 201**

```json
{
  "data": {
    "message": "If this phone number is eligible, an OTP will be sent.",
    "expiresIn": 300,
    "resendAvailableIn": 60
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.

### Verify recovery OTP

**POST `/api/v1/auth/forgot-password/verify-otp`** · Public. No bearer required.

`phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit. `otp` is a required six-digit string.

Requires an active account and a valid unconsumed recovery challenge. The code is consumed and a separate single-use reset grant is returned.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/forgot-password/verify-otp' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"phone":"<PHONE>","otp":"<OTP>"}'
```

**Success 201**

```json
{
  "data": {
    "resetToken": "<RESET_TOKEN>",
    "expiresIn": 300
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 422 `OTP_INVALID` for missing, incorrect, used, or ineligible challenges, `OTP_EXPIRED` for expiry, or `OTP_ATTEMPTS_EXCEEDED` for exhausted attempts.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.

### Reset password

**POST `/api/v1/auth/reset-password`** · Public. No bearer required.

`resetToken` is a required 64-character base64url string. `password` and `passwordConfirmation` are required strings, at least 12 characters and at most 72 UTF-8 bytes, and must match.

A live, unconsumed recovery grant is required. Reset consumes outstanding grants and revokes existing refresh tokens. Sign in with the new password. Existing access JWTs can remain valid until expiry if the account remains eligible.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/reset-password' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"resetToken":"<RESET_TOKEN>","password":"<NEW_PASSWORD>","passwordConfirmation":"<NEW_PASSWORD>"}'
```

**Success 201**

```json
{
  "data": {
    "revokedSessions": 2
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 422 `RESET_TOKEN_INVALID` for an invalid, expired, or used grant, or `PASSWORD_MISMATCH` for a mismatch.
- 429 `RATE_LIMITED` on quota exhaustion and 503 `AUTH_RATE_LIMIT_UNAVAILABLE` when Redis checks fail.

### Rotate a refresh token

**POST `/api/v1/auth/refresh-token`** · Public. No bearer required.

`refreshToken` is a required 64-character base64url string.

Requires an unexpired and unrevoked token for an active account. Replace the old token immediately with the returned one. Reuse of an unexpired revoked token revokes its entire family.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/refresh-token' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  --data '{"refreshToken":"<REFRESH_TOKEN>"}'
```

**Success 201**

```json
{
  "data": {
    "accessToken": "<ACCESS_TOKEN>",
    "refreshToken": "<REFRESH_TOKEN>",
    "expiresIn": 900,
    "refreshExpiresIn": 604800
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `REFRESH_TOKEN_INVALID`, `REFRESH_TOKEN_EXPIRED`, `REFRESH_TOKEN_REUSE`, or `ACCOUNT_DISABLED`. The disabled-account code applies to a live token for a disabled account.
- 503 `SERVICE_UNAVAILABLE` with message `ROLE_CONFIGURATION_MISSING` if a required role is absent.

### Log out of a refresh family

**POST `/api/v1/auth/logout`** · Protected. Authenticated account.

`refreshToken` is optional. If supplied, it must be a non-null 64-character base64url string. `{}` is valid.

An unexpired owned active token or rotated ancestor selects a family to revoke. Missing, unknown, foreign, expired, and already-revoked terminal inputs are successful no-ops. Existing eligible access JWTs can remain valid until expiry.

```bash
curl -X POST 'http://localhost:3000/api/v1/auth/logout' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"refreshToken":"<REFRESH_TOKEN>"}'
```

**Success 201**

```json
{
  "data": {
    "loggedOut": true
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.

## Account management

### Read current account

**GET `/api/v1/account/me`** · Protected. Authenticated account.

No body or query parameters.

Returns only the current account. `provider` is either `null` or an object containing the linked Provider `id`.

```bash
curl -X GET 'http://localhost:3000/api/v1/account/me' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": {
    "id": "<USER_ID>",
    "fullName": "Test User",
    "phone": "<PHONE>",
    "status": "ACTIVE",
    "phoneVerifiedAt": "2026-11-30T10:00:00.000Z",
    "provider": null
  }
}
```

**Errors**

- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.

### Update current profile

**PATCH `/api/v1/account/me`** · Protected. Authenticated account.

`fullName` is a string of 2–150 characters. It is optional and nullable. An omitted or null value leaves the name unchanged.

Only the current account name can be updated. The body accepts no phone, role, permission, or status fields.

```bash
curl -X PATCH 'http://localhost:3000/api/v1/account/me' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"fullName":"Updated User"}'
```

**Success 200**

```json
{
  "data": {
    "id": "<USER_ID>",
    "fullName": "Updated User",
    "phone": "<PHONE>",
    "status": "ACTIVE",
    "phoneVerifiedAt": "2026-11-30T10:00:00.000Z",
    "provider": null
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.

## Admin management

### List Admin accounts

**GET `/api/v1/admin/admins`** · Protected. SUPER_ADMIN and `admin.accounts.manage`.

`cursor` is an optional opaque string from the preceding page, at most 128 characters. `limit` is an optional integer from 1–100, default 25. `search` is an optional trimmed nonempty string up to 120 characters, matched case-insensitively as a literal substring. `%`, `_`, and `!` are literal. Results are ordered by ascending UUID. `status` is optional and accepts `ACTIVE` or `SUSPENDED`.

Search matches name or phone. Deleted accounts and accounts holding `SUPER_ADMIN` are excluded.

```bash
curl -X GET 'http://localhost:3000/api/v1/admin/admins?limit=25&status=ACTIVE' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <SUPER_ADMIN_ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": {
    "items": [
      {
        "id": "<USER_ID>",
        "fullName": "Test User",
        "phone": "<PHONE>",
        "status": "ACTIVE",
        "phoneVerifiedAt": "2026-11-30T10:00:00.000Z"
      }
    ],
    "nextCursor": null
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 400 `BAD_REQUEST` with message `INVALID_CURSOR` for invalid or mismatched cursors.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.

### Create an Admin account

**POST `/api/v1/admin/admins`** · Protected. SUPER_ADMIN and `admin.accounts.manage`.

`fullName` is a string of 2–150 characters. Name and phone are trimmed. `phone` is a required string. The backend trims it then requires `+` followed by 8–15 digits with a nonzero first digit. `password` is required, nonblank, at least 12 characters and at most 72 UTF-8 bytes.

The phone must be unique. The account receives `ADMIN` and `CLIENT`. The response starts with `phoneVerifiedAt: null`. Use registration resend and verification to verify the phone before login.

```bash
curl -X POST 'http://localhost:3000/api/v1/admin/admins' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <SUPER_ADMIN_ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"fullName":"Managed Admin","phone":"<NEW_ADMIN_PHONE>","password":"<NEW_PASSWORD>"}'
```

**Success 201**

```json
{
  "data": {
    "id": "<ADMIN_ID>",
    "fullName": "Test User",
    "phone": "<NEW_ADMIN_PHONE>",
    "status": "ACTIVE",
    "phoneVerifiedAt": null
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 409 `CONFLICT` with message `ACCOUNT_OR_EMPLOYEE_ALREADY_EXISTS` for a duplicate phone, employee code, or employee-user link as applicable.
- 422 `VALIDATION_ERROR` with message `PASSWORD_TOO_LONG` if the password exceeds bcrypt’s byte limit.
- 503 `SERVICE_UNAVAILABLE` with message `ROLE_CONFIGURATION_MISSING` if a required role is absent.

### Read an Admin account

**GET `/api/v1/admin/admins/{id}`** · Protected. SUPER_ADMIN and `admin.accounts.manage`.

`id` is the Admin user UUID.

The target must hold `ADMIN`, be undeleted, and have no `SUPER_ADMIN` role.

```bash
curl -X GET 'http://localhost:3000/api/v1/admin/admins/<ADMIN_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <SUPER_ADMIN_ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": {
    "id": "<USER_ID>",
    "fullName": "Test User",
    "phone": "<PHONE>",
    "status": "ACTIVE",
    "phoneVerifiedAt": "2026-11-30T10:00:00.000Z"
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 404 `NOT_FOUND` for missing or hidden records.

### Update or suspend an Admin

**PATCH `/api/v1/admin/admins/{id}`** · Protected. SUPER_ADMIN and `admin.accounts.manage`.

`id` is the Admin user UUID. `fullName` is optional, trimmed, and 2–150 characters. `status` is optional and accepts `ACTIVE` or `SUSPENDED`. Both reject null.

The target must be an undeleted Admin without `SUPER_ADMIN`. Suspension advances the bearer version and revokes refresh sessions. Reactivation does not restore past sessions.

```bash
curl -X PATCH 'http://localhost:3000/api/v1/admin/admins/<ADMIN_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <SUPER_ADMIN_ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"status":"SUSPENDED"}'
```

**Success 200**

```json
{
  "data": {
    "id": "<USER_ID>",
    "fullName": "Test User",
    "phone": "<PHONE>",
    "status": "SUSPENDED",
    "phoneVerifiedAt": "2026-11-30T10:00:00.000Z"
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 404 `NOT_FOUND` for missing or hidden records.

### Soft-delete an Admin

**DELETE `/api/v1/admin/admins/{id}`** · Protected. SUPER_ADMIN and `admin.accounts.manage`.

`id` is the Admin user UUID. No body.

The target must be an undeleted Admin without `SUPER_ADMIN`. Deletion sets `DELETED` and invalidates access and refresh credentials.

```bash
curl -X DELETE 'http://localhost:3000/api/v1/admin/admins/<ADMIN_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <SUPER_ADMIN_ACCESS_TOKEN>'
```

**Success 204** · Empty body.

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 404 `NOT_FOUND` for missing or hidden records.

## Employee management

### List employee profiles

**GET `/api/v1/admin/employees`** · Protected. ADMIN or SUPER_ADMIN and `admin.employees.manage`.

`cursor` is an optional opaque string from the preceding page, at most 128 characters. `limit` is an optional integer from 1–100, default 25. `search` is an optional trimmed nonempty string up to 120 characters, matched case-insensitively as a literal substring. `%`, `_`, and `!` are literal. Results are ordered by ascending UUID. Optional `isActive` accepts `true` or `false`. Optional trimmed `jobTitle` accepts 1–100 characters and matches case-insensitively and exactly.

Search matches employee code or job title. Filters combine with search. Profiles linked to `ADMIN` or `SUPER_ADMIN` are excluded.

```bash
curl -X GET 'http://localhost:3000/api/v1/admin/employees?limit=25&isActive=true' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <MANAGEMENT_ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": {
    "items": [
      {
        "id": "<EMPLOYEE_ID>",
        "userId": "<USER_ID>",
        "employeeCode": "TEST-EMPLOYEE",
        "jobTitle": "SUPPORT",
        "isActive": true,
        "createdAt": "2026-11-30T10:00:00.000Z",
        "updatedAt": "2026-11-30T10:00:00.000Z"
      }
    ],
    "nextCursor": null
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 400 `BAD_REQUEST` with message `INVALID_CURSOR` for invalid or mismatched cursors.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.

### Create an employee profile

**POST `/api/v1/admin/employees`** · Protected. ADMIN or SUPER_ADMIN and `admin.employees.manage`.

`userId` is a required UUID. `employeeCode` is a required nonblank string of at most 50 characters, stored verbatim. `jobTitle` is optional, trimmed, nullable, and 1–100 characters when present as text. `isActive` is an optional non-null boolean, default `true`.

Requires an existing undeleted user with no `ADMIN` or `SUPER_ADMIN` role and no employee profile. The code must be unique and comparisons for uniqueness are case-sensitive. The account receives `EMPLOYEE`.

```bash
curl -X POST 'http://localhost:3000/api/v1/admin/employees' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <MANAGEMENT_ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"userId":"<USER_ID>","employeeCode":"TEST-EMPLOYEE","jobTitle":"SUPPORT","isActive":true}'
```

**Success 201**

```json
{
  "data": {
    "id": "<EMPLOYEE_ID>",
    "userId": "<USER_ID>",
    "employeeCode": "TEST-EMPLOYEE",
    "jobTitle": "SUPPORT",
    "isActive": true,
    "createdAt": "2026-11-30T10:00:00.000Z",
    "updatedAt": "2026-11-30T10:00:00.000Z"
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 403 `FORBIDDEN` with message `EMPLOYEE_TARGET_PRIVILEGED` for privileged targets.
- 404 `NOT_FOUND` for missing or hidden records.
- 409 `CONFLICT` with message `ACCOUNT_OR_EMPLOYEE_ALREADY_EXISTS` for a duplicate phone, employee code, or employee-user link as applicable.
- 503 `SERVICE_UNAVAILABLE` with message `ROLE_CONFIGURATION_MISSING` if a required role is absent.

### Read an employee profile

**GET `/api/v1/admin/employees/{id}`** · Protected. ADMIN or SUPER_ADMIN and `admin.employees.manage`.

`id` is the employee profile UUID.

Must be a visible employee profile. Inactive profiles remain readable.

```bash
curl -X GET 'http://localhost:3000/api/v1/admin/employees/<EMPLOYEE_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <MANAGEMENT_ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": {
    "id": "<EMPLOYEE_ID>",
    "userId": "<USER_ID>",
    "employeeCode": "TEST-EMPLOYEE",
    "jobTitle": "SUPPORT",
    "isActive": true,
    "createdAt": "2026-11-30T10:00:00.000Z",
    "updatedAt": "2026-11-30T10:00:00.000Z"
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 404 `NOT_FOUND` for missing or hidden records.

### Update an employee profile

**PATCH `/api/v1/admin/employees/{id}`** · Protected. ADMIN or SUPER_ADMIN and `admin.employees.manage`.

`id` is the employee profile UUID. `employeeCode`, `jobTitle`, and `isActive` use the create rules and are all optional. `userId` is rejected.

Requires a visible profile linked to an eligible undeleted, non-privileged account. Active updates ensure the `EMPLOYEE` role exists.

```bash
curl -X PATCH 'http://localhost:3000/api/v1/admin/employees/<EMPLOYEE_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <MANAGEMENT_ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"jobTitle":"TECHNICIAN"}'
```

**Success 200**

```json
{
  "data": {
    "id": "<EMPLOYEE_ID>",
    "userId": "<USER_ID>",
    "employeeCode": "TEST-EMPLOYEE",
    "jobTitle": "TECHNICIAN",
    "isActive": true,
    "createdAt": "2026-11-30T10:00:00.000Z",
    "updatedAt": "2026-11-30T10:00:00.000Z"
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 404 `NOT_FOUND` for missing or hidden records.
- 409 `CONFLICT` with message `ACCOUNT_OR_EMPLOYEE_ALREADY_EXISTS` for a duplicate phone, employee code, or employee-user link as applicable.
- 503 `SERVICE_UNAVAILABLE` with message `ROLE_CONFIGURATION_MISSING` if a required role is absent.

### Deactivate an employee profile

**DELETE `/api/v1/admin/employees/{id}`** · Protected. ADMIN or SUPER_ADMIN and `admin.employees.manage`.

`id` is the employee profile UUID. No body.

Sets `isActive` to false for a visible profile with an eligible linked user. The profile and task history persist. Employee-only access is removed, while ordinary account access follows the linked user’s eligibility.

```bash
curl -X DELETE 'http://localhost:3000/api/v1/admin/employees/<EMPLOYEE_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <MANAGEMENT_ACCESS_TOKEN>'
```

**Success 204** · Empty body.

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` when current grants are insufficient.
- 404 `NOT_FOUND` for missing or hidden records.

## Addresses

### List owned addresses

**GET `/api/v1/account/addresses`** · Protected. Authenticated account.

No body, search, or pagination parameters.

Returns addresses for the authenticated account only. Extra nullable fields shown here are read-only in these APIs. Latitude and longitude are decimal strings when present.

```bash
curl -X GET 'http://localhost:3000/api/v1/account/addresses' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": [
    {
      "id": "<ADDRESS_ID>",
      "userId": "<USER_ID>",
      "addressType": "HOME",
      "label": null,
      "city": "Damascus",
      "area": "Central",
      "street": null,
      "isDefault": true,
      "createdAt": "2026-11-30T10:00:00.000Z",
      "recipientName": null,
      "recipientPhone": null,
      "country": null,
      "building": null,
      "floor": null,
      "apartment": null,
      "latitude": null,
      "longitude": null,
      "additionalDirections": null
    }
  ]
}
```

**Errors**

- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.

### Create an owned address

**POST `/api/v1/account/addresses`** · Protected. Authenticated account.

`addressType` is optional and accepts `HOME`, `WORK`, or `OTHER`. `label` and `street` are optional nullable strings of at most 100 and 200 characters. `isDefault` is an optional boolean. `city` and `area` are strings of 2–100 and 2–150 characters. All fields except `label` and `street` reject null. `city` and `area` are required. Defaults are `OTHER`, `false`, and null for omitted label or street.

Ownership comes from the authenticated account. Setting `isDefault` clears the prior default in the same transaction. Creation returns the complete address record. Read-only fields are initially null.

```bash
curl -X POST 'http://localhost:3000/api/v1/account/addresses' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"addressType":"HOME","city":"Damascus","area":"Central","isDefault":true}'
```

**Success 201**

```json
{
  "data": {
    "id": "<ADDRESS_ID>",
    "userId": "<USER_ID>",
    "addressType": "HOME",
    "label": null,
    "city": "Damascus",
    "area": "Central",
    "street": null,
    "isDefault": true,
    "createdAt": "2026-11-30T10:00:00.000Z",
    "recipientName": null,
    "recipientPhone": null,
    "country": null,
    "building": null,
    "floor": null,
    "apartment": null,
    "latitude": null,
    "longitude": null,
    "additionalDirections": null
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` for an unknown or foreign valid UUID or when the owner is unavailable during the operation.

### Update an owned address

**PATCH `/api/v1/account/addresses/{addressId}`** · Protected. Authenticated account.

`addressId` is an address UUID. `addressType` is optional and accepts `HOME`, `WORK`, or `OTHER`. `label` and `street` are optional nullable strings of at most 100 and 200 characters. `isDefault` is an optional boolean. `city` and `area` are strings of 2–100 and 2–150 characters. All fields except `label` and `street` reject null. All fields are optional.

Only an owned address can be changed. Explicit null clears label or street. Setting the default clears the prior default; unsetting it does not select a replacement.

```bash
curl -X PATCH 'http://localhost:3000/api/v1/account/addresses/<ADDRESS_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>' \
  -H 'Content-Type: application/json' \
  --data '{"label":"Home","street":null}'
```

**Success 200**

```json
{
  "data": {
    "id": "<ADDRESS_ID>",
    "userId": "<USER_ID>",
    "addressType": "HOME",
    "label": "Home",
    "city": "Damascus",
    "area": "Central",
    "street": null,
    "isDefault": true,
    "createdAt": "2026-11-30T10:00:00.000Z",
    "recipientName": null,
    "recipientPhone": null,
    "country": null,
    "building": null,
    "floor": null,
    "apartment": null,
    "latitude": null,
    "longitude": null,
    "additionalDirections": null
  }
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` for an unknown or foreign valid UUID or when the owner is unavailable during the operation.

### Delete an owned address

**DELETE `/api/v1/account/addresses/{addressId}`** · Protected. Authenticated account.

`addressId` is an address UUID. No body.

Requires ownership. Deleting a default leaves no replacement. An address referenced by an order can fail with the generic internal error because the database restricts deletion.

```bash
curl -X DELETE 'http://localhost:3000/api/v1/account/addresses/<ADDRESS_ID>' \
  -H 'Accept: application/json' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>'
```

**Success 200**

```json
{
  "data": null
}
```

**Errors**

- 400 `VALIDATION_ERROR` for invalid fields or `BAD_REQUEST` for malformed JSON.
- 401 `UNAUTHORIZED` for missing, invalid, expired, or ineligible bearer authentication.
- 403 `FORBIDDEN` for an unknown or foreign valid UUID or when the owner is unavailable during the operation.

## Health

### Check backend dependencies

**GET `/api/v1/health`** · Public. No bearer required.

No body, path, or query parameters.

Both PostgreSQL and Redis must answer their probes.

```bash
curl -X GET 'http://localhost:3000/api/v1/health' \
  -H 'Accept: application/json'
```

**Success 200**

```json
{
  "data": {
    "status": "ok",
    "postgres": "up",
    "redis": "up"
  }
}
```

**Errors**

- 503 `SERVICE_UNAVAILABLE` when either dependency fails. `error.details` contains `postgres` and `redis`, each `up` or `down`.
