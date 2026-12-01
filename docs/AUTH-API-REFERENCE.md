# Kanz Tools Authentication API Reference

For frontend integration and verified current request and response formats, use the [Working API documentation](./WORKING-API-DOCUMENTATION.md). The examples below are retained for historical reference.

This reference documents the authentication, current-account, address, and
administration endpoints implemented by the NestJS backend. It is
based on the controllers, DTOs, services, guards, global response handling,
and runtime configuration in this repository.

> The examples use fictional values and token placeholders. Do not copy tokens
> from examples into production. OTPs are delivered through WhatsApp and are
> never returned by the API.

## 1. API overview

### Base URL and version

- Local base URL: `http://localhost:3000` (the default `PORT` is `3000`).
- API base path/version: `{{baseUrl}}/api/v1`.
- Example full route: `http://localhost:3000/api/v1/auth/register`.
- `PORT` can change the host port; the `/api/v1` prefix is configured in
  `src/main.ts`.

### Swagger

When the backend is running, the runtime-generated Swagger UI is:

- `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs-json`

The Swagger UI is mounted outside the `/api/v1` API prefix. The repository
also contains `Kanz-Tools-Frontend-Swagger-v1.1.yaml`; use the running
Swagger UI and this reference for the current implementation.

### Authentication and headers

- Protected routes use an access JWT in `Authorization: Bearer <accessToken>`.
- Refresh tokens are opaque values, not JWTs. Send them in JSON request bodies
  to the refresh and logout routes.
- Access JWTs use HS256. PostgreSQL supplies current account eligibility and authorization on every protected request. New access JWTs omit the retired Provider capability claim.
- Refresh tokens are random opaque values. Only their SHA-256 hashes are
  stored server-side. Refresh rotates the token and reuses the same token
  family; reuse of a revoked token revokes that family.
- No authentication cookies, query parameters, or CSRF tokens are used by
  these routes.
- For JSON requests, send:

  ```http
  Accept: application/json
  Content-Type: application/json
  ```

- Protected JSON requests additionally require:

  ```http
  Authorization: Bearer <accessToken>
  ```

- `GET` and bodyless `DELETE` requests do not need `Content-Type`.
- Never call GREEN-API from the browser. Provider credentials and the
  WhatsApp send request are server-side only.

### Common response format

All successful controller responses are wrapped by the global response
interceptor:

```json
{
  "data": {}
}
```

Errors are returned by the global exception filter:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description",
    "details": null
  }
}
```

DTO validation errors use HTTP `400`, code `VALIDATION_ERROR`, and a `details`
array containing the class-validator messages for the invalid fields. For
example (the detail text is generated from the specific failed constraint):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The supplied data is invalid",
    "details": ["<class-validator message for the invalid field>"]
  }
}
```

The exact validation message and number of `details` entries depend on which
fields failed. The global validation pipe rejects unknown body properties
(`forbidNonWhitelisted: true`).

### Shared error examples

The endpoint entries below identify the status and code. Except where noted,
each body uses this global exception-filter shape:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Actual message for the condition",
    "details": null
  }
}
```

For custom errors, the following status/code/message combinations are returned:

| HTTP | Code | Message |
|---:|---|---|
| 401 | `UNAUTHORIZED` | `UNAUTHENTICATED` for a missing user; Passport may return `Unauthorized` for an invalid/missing Bearer token |
| 401 | `INVALID_CREDENTIALS` | `Invalid phone number or password` |
| 401 | `REFRESH_TOKEN_INVALID` | `Refresh token is invalid or expired` |
| 401 | `REFRESH_TOKEN_EXPIRED` | `Refresh token has expired` |
| 401 | `REFRESH_TOKEN_REUSE` | `Refresh-token reuse detected` |
| 401 | `ACCOUNT_DISABLED` | `Account is disabled` |
| 401 | `RESET_TOKEN_INVALID` | `Reset token is invalid` |
| 403 | `FORBIDDEN` | `FORBIDDEN` |
| 403 | `PHONE_NOT_VERIFIED` | `Phone number is not verified` |
| 403 | `ACCOUNT_DISABLED` | `Account is disabled` |
| 409 | `PHONE_ALREADY_REGISTERED` | `Phone number is already registered` |
| 422 | `PASSWORD_MISMATCH` | `Password confirmation does not match` |
| 422 | `OTP_INVALID` | `The OTP is invalid` |
| 422 | `OTP_EXPIRED` | `The OTP has expired` |
| 422 | `OTP_ATTEMPTS_EXCEEDED` | `Too many OTP attempts` |
| 422 | `RESET_TOKEN_INVALID` | `Reset token is invalid or expired` |
| 429 | `RATE_LIMITED` | `Too many requests` |
| 503 | `OTP_DELIVERY_FAILED` | Provider/network-dependent safe WhatsApp delivery failure message |
| 503 | `SERVICE_UNAVAILABLE` | `ROLE_CONFIGURATION_MISSING` when the required seeded role is unavailable |
| 500 | `INTERNAL_ERROR` | `An unexpected error occurred` |

For example, the code/message pair for an incorrect OTP is:

```json
{
  "error": {
    "code": "OTP_INVALID",
    "message": "The OTP is invalid",
    "details": null
  }
}
```

Any endpoint may return HTTP `500 INTERNAL_ERROR` for an unhandled server
failure. The endpoint-specific error lists below refer to these shared error
responses unless they show a complete body inline.

### OTP, token, and throttling behavior

- Phone numbers use the DTO pattern `+` followed by 8–15 digits, with the
  first digit non-zero: `^\+[1-9]\d{7,14}$`.
- OTPs are six decimal digits, generated by the backend, hashed before
  database storage, sent through GREEN-API `sendMessage`, and not included in
  any API response.
- Registration and password-reset OTPs expire after **300 seconds (5
  minutes)** and allow at most **5 incorrect attempts per challenge**.
- The default resend cooldown is **60 seconds** for each purpose. It is
  configurable through the server environment.
- An OTP issuance limit of 5 requests per phone/purpose per hour applies.
  OTP verification is limited to 20 requests per phone/purpose per 15 minutes.
  Login is limited to 10 attempts per phone per 15 minutes.
- A cooldown response is a successful HTTP `201` response and does not send a
  new OTP. A successful new issuance invalidates the previous active OTP for
  that phone and purpose.
- The authentication service's default access-token lifetime is 900 seconds
  (15 minutes); its default refresh-token lifetime is 604800 seconds (7 days).
  These token lifetime values can be overridden by backend configuration.
- GREEN-API request rejection, network failure, or a response without a
  message ID is returned as `503 OTP_DELIVERY_FAILED`. A GREEN-API message ID
  confirms API acceptance; asynchronous WhatsApp delivery receipts are not
  currently handled by a webhook in this backend.
- The GREEN-API sender uses an HTTPS base URL and invokes its
  `waInstance{instanceId}/sendMessage/{instanceToken}` endpoint with
  `chatId: "<country-code-and-number>@c.us"` and a backend-generated message.
  The instance credentials are never sent to or required by the frontend.

## 2. Complete endpoint reference

### 2.1 Register / request registration OTP

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/register`
- **Authentication required:** No (`@Public`)
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "fullName": "Rana Haddad",
    "phone": "+963912345678",
    "password": "KanzRental!2026",
    "passwordConfirmation": "KanzRental!2026"
  }
  ```

- **Fields:**
  - `fullName` — required string, 2–150 characters.
  - `phone` — required E.164-style string matching
    `^\+[1-9]\d{7,14}$`; used as the WhatsApp destination and account phone.
  - `password` — required string, 12–72 characters.
  - `passwordConfirmation` — required string, 12–72 characters; must exactly
    match `password`.
- **Success:** HTTP `201 Created`. The user is created as a `CLIENT` with
  `phoneVerifiedAt: null`; the generated OTP is sent through the backend
  GREEN-API sender.

  ```json
  {
    "data": {
      "message": "OTP sent successfully",
      "expiresIn": 300,
      "resendAvailableIn": 60
    }
  }
  ```

- **Errors:**
  - HTTP `400 VALIDATION_ERROR` — malformed fields, unknown properties, or
    field length/type violations (common error format above).
  - HTTP `409 PHONE_ALREADY_REGISTERED`:

    ```json
    {
      "error": {
        "code": "PHONE_ALREADY_REGISTERED",
        "message": "Phone number is already registered",
        "details": null
      }
    }
    ```

  - HTTP `422 PASSWORD_MISMATCH` when confirmation differs.
  - HTTP `429 RATE_LIMITED` when the issuance rate limit is exceeded.
  - HTTP `503 OTP_DELIVERY_FAILED` if GREEN-API cannot accept the message.
    The user record has already been created at this point; the user can use
    the resend route to request another OTP.

### 2.2 Verify registration OTP

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/verify-otp`
- **Authentication required:** No (`@Public`)
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "phone": "+963912345678",
    "otp": "418205"
  }
  ```

- **Fields:**
  - `phone` — required; same phone used during registration.
  - `otp` — required string containing exactly six digits.
- **Success:** HTTP `201 Created`. The OTP is consumed, the phone is marked
  verified, and a session is created.

  ```json
  {
    "data": {
      "accessToken": "<signed-access-JWT>",
      "refreshToken": "<opaque-refresh-token>",
      "expiresIn": 900,
      "refreshExpiresIn": 604800
    }
  }
  ```

- **Errors:**
  - HTTP `400 VALIDATION_ERROR` — invalid phone/OTP format or unknown body
    fields.
  - HTTP `422 OTP_INVALID` — no active matching challenge or incorrect code:

    ```json
    {
      "error": {
        "code": "OTP_INVALID",
        "message": "The OTP is invalid",
        "details": null
      }
    }
    ```

  - HTTP `422 OTP_EXPIRED` — challenge lifetime has elapsed.
  - HTTP `422 OTP_ATTEMPTS_EXCEEDED` — the fifth incorrect attempt has been
    reached, or the challenge has already reached its attempt limit.
  - HTTP `429 RATE_LIMITED` — verification request rate limit exceeded.

### 2.3 Resend registration or password-reset OTP

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/resend-otp`
- **Authentication required:** No (`@Public`)
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body (registration):**

  ```json
  {
    "phone": "+963912345678",
    "purpose": "REGISTER"
  }
  ```

- **Request body (password reset):**

  ```json
  {
    "phone": "+963912345678",
    "purpose": "PASSWORD_RESET"
  }
  ```

- **Fields:**
  - `phone` — required E.164-style phone number.
  - `purpose` — required enum: `REGISTER` or `PASSWORD_RESET` (the service
    maps `REGISTER` to the stored `REGISTRATION` purpose).
- **Success:** HTTP `201 Created`. A successfully sent new OTP invalidates
  the previous active OTP for that purpose.

  ```json
  {
    "data": {
      "message": "OTP sent successfully",
      "expiresIn": 300,
      "resendAvailableIn": 60
    }
  }
  ```

- **Cooldown response:** HTTP `201 Created`; no new message is sent:

  ```json
  {
    "data": {
      "message": "OTP resend cooldown active",
      "expiresIn": 300,
      "resendAvailableIn": 42
    }
  }
  ```

- **Unknown phone:** The service does not send an OTP and returns a generic
  eligibility response:

  ```json
  {
    "data": {
      "message": "If this phone number is eligible, an OTP will be sent.",
      "expiresIn": 300,
      "resendAvailableIn": 0
    }
  }
  ```

- **Account-enumeration caveat:** The unknown-phone message and
  `resendAvailableIn: 0` differ from successful issuance and active-cooldown
  responses. Provider failures are also returned for known eligible accounts.
  Therefore this implementation does not make all outcomes indistinguishable
  and should not be described as fully resistant to account enumeration.

- **Errors:** HTTP `400 VALIDATION_ERROR`, `429 RATE_LIMITED`, or
  `503 OTP_DELIVERY_FAILED` for the relevant input, rate, or provider failure.

### 2.4 Login

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/login`
- **Authentication required:** No (`@Public`)
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "phone": "+963912345678",
    "password": "KanzRental!2026"
  }
  ```

- **Fields:**
  - `phone` — required E.164-style phone number.
  - `password` — required string. The login DTO checks it is a string; it
    does not apply the registration password length rules.
- **Success:** HTTP `201 Created`; same session response as registration OTP
  verification.

  ```json
  {
    "data": {
      "accessToken": "<signed-access-JWT>",
      "refreshToken": "<opaque-refresh-token>",
      "expiresIn": 900,
      "refreshExpiresIn": 604800
    }
  }
  ```

- **Errors:**
  - HTTP `400 VALIDATION_ERROR` — invalid phone/body.
  - HTTP `401 INVALID_CREDENTIALS` for an unknown phone or wrong password:

    ```json
    {
      "error": {
        "code": "INVALID_CREDENTIALS",
        "message": "Invalid phone number or password",
        "details": null
      }
    }
    ```

  - HTTP `403 PHONE_NOT_VERIFIED` if phone verification has not completed.
  - HTTP `403 ACCOUNT_DISABLED` if the account is not `ACTIVE`.
  - HTTP `429 RATE_LIMITED` after 10 attempts per phone within 15 minutes.

### 2.5 Forgot password / request password-reset OTP

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/forgot-password`
- **Authentication required:** No (`@Public`)
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "phone": "+963912345678"
  }
  ```

- **Fields:**
  - `phone` — required E.164-style phone number.
- **Success:** HTTP `201 Created`. For an eligible existing account, the
  backend sends a password-reset OTP through GREEN-API.

  ```json
  {
    "data": {
      "message": "OTP sent successfully",
      "expiresIn": 300,
      "resendAvailableIn": 60
    }
  }
  ```

- **Unknown phone:** HTTP `201 Created`; no OTP is sent and an eligibility
  message is returned:

  ```json
  {
    "data": {
      "message": "If this phone number is eligible, an OTP will be sent.",
      "expiresIn": 300,
      "resendAvailableIn": 0
    }
  }
  ```

- **Account-enumeration caveat:** Successful issuance returns
  `OTP sent successfully`, whereas an unknown phone returns the eligibility
  message above. Cooldown and provider-failure outcomes also differ. This is
  the actual service behavior; callers must not assume these responses are
  indistinguishable.

- **Errors:** HTTP `400 VALIDATION_ERROR`, `429 RATE_LIMITED`, or
  `503 OTP_DELIVERY_FAILED` for an eligible account when issuance is throttled
  or GREEN-API delivery is rejected.

### 2.6 Verify password-reset OTP

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/forgot-password/verify-otp`
- **Authentication required:** No (`@Public`)
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "phone": "+963912345678",
    "otp": "639184"
  }
  ```

- **Fields:** `phone` is required and must be E.164-style; `otp` is required
  and must contain exactly six digits.
- **Success:** HTTP `201 Created`. The OTP is consumed and a one-use reset
  token is returned. The reset token is an opaque backend-generated value,
  stored as a hash, and expires after 300 seconds.

  ```json
  {
    "data": {
      "resetToken": "<opaque-password-reset-token>",
      "expiresIn": 300
    }
  }
  ```

- **Errors:** HTTP `400 VALIDATION_ERROR`; HTTP `422 OTP_INVALID`,
  `OTP_EXPIRED`, or `OTP_ATTEMPTS_EXCEEDED`; HTTP `429 RATE_LIMITED`.

### 2.7 Reset password

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/reset-password`
- **Authentication required:** No (`@Public`); possession of the reset token
  is the authorization for this operation.
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "resetToken": "<opaque-password-reset-token>",
    "password": "NewKanzPassword!2026",
    "passwordConfirmation": "NewKanzPassword!2026"
  }
  ```

- **Fields:**
  - `resetToken` — required string, minimum 32 characters; use the value from
    `forgot-password/verify-otp`.
  - `password` — required string, 12–72 characters.
  - `passwordConfirmation` — required string, 12–72 characters, must match
    `password`.
- **Success:** HTTP `201 Created`. The reset token is consumed, the password
  is changed, and active refresh-token sessions are revoked.

  ```json
  {
    "data": {
      "revokedSessions": 1
    }
  }
  ```

  `revokedSessions` is the actual affected-row count and may be zero. Existing
  access JWTs are not stored/revoked individually; they remain usable until
  their expiration.

- **Errors:**
  - HTTP `400 VALIDATION_ERROR`.
  - HTTP `422 PASSWORD_MISMATCH` if the new password and confirmation differ.
  - HTTP `422 RESET_TOKEN_INVALID` if the token is unknown, consumed, or
    expired.
  - HTTP `401 RESET_TOKEN_INVALID` if its associated user no longer exists.

### 2.8 Refresh access and refresh tokens

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/refresh-token`
- **Authentication required:** No (`@Public`); send the refresh token in the
  body, not as a Bearer access token.
- **Headers:** `Accept: application/json`,
  `Content-Type: application/json`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "refreshToken": "<opaque-refresh-token>"
  }
  ```

- **Fields:** `refreshToken` is required string with minimum length 32.
- **Success:** HTTP `201 Created`. The old refresh token is revoked and a new
  access token and refresh token are returned in the same family.

  ```json
  {
    "data": {
      "accessToken": "<new-signed-access-JWT>",
      "refreshToken": "<new-opaque-refresh-token>",
      "expiresIn": 900,
      "refreshExpiresIn": 604800
    }
  }
  ```

- **Errors:** HTTP `400 VALIDATION_ERROR`; HTTP `401` with one of:
  - `REFRESH_TOKEN_INVALID` — unknown token.
  - `REFRESH_TOKEN_EXPIRED` — expired token.
  - `REFRESH_TOKEN_REUSE` — a revoked token was presented; the service
    revokes the token family.
  - `ACCOUNT_DISABLED` — associated user is absent or not active.

  Example:

  ```json
  {
    "error": {
      "code": "REFRESH_TOKEN_REUSE",
      "message": "Refresh-token reuse detected",
      "details": null
    }
  }
  ```

### 2.9 Logout

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/logout`
- **Authentication required:** Yes; a valid access Bearer token is required
  by the global JWT guard.
- **Headers:** `Accept: application/json`, `Content-Type: application/json`,
  `Authorization: Bearer <accessToken>`
- **Cookies/query/path parameters:** None
- **Request body:** `refreshToken` is optional.

  ```json
  {
    "refreshToken": "<opaque-refresh-token>"
  }
  ```

  An empty object `{}` is valid but does not revoke a refresh session.
- **Success:** HTTP `201 Created`:

  ```json
  {
    "data": {
      "loggedOut": true
    }
  }
  ```

  A current or rotated unexpired token owned by the caller revokes its refresh family. Missing, unknown, foreign, expired, or already revoked terminal tokens return the same success response as a no-op. The access JWT can remain usable until its normal expiry.
- **Errors:** HTTP `400 VALIDATION_ERROR` for a non-string `refreshToken`;
  HTTP `401 UNAUTHORIZED` if the Bearer token is missing, invalid, or expired.

### 2.10 Get current account profile

- **Method:** `GET`
- **URL:** `{{baseUrl}}/api/v1/account/me`
- **Authentication required:** Yes; Bearer access token.
- **Headers:** `Accept: application/json`,
  `Authorization: Bearer <accessToken>`
- **Cookies/query/path parameters:** None; no request body.
- **Success:** HTTP `200 OK`:

  ```json
  {
    "data": {
      "id": "493c4d92-e994-4c0f-b4f3-a47c83266c6f",
      "fullName": "Rana Haddad",
      "phone": "+963912345678",
      "status": "ACTIVE",
      "phoneVerifiedAt": "2026-11-29T12:15:00.000Z",
      "provider": {
        "userId": "493c4d92-e994-4c0f-b4f3-a47c83266c6f"
      }
    }
  }
  ```

  `provider` is `null` when the user has no owner business profile. The response
  does not include password hashes or email.
- **Errors:** HTTP `401 UNAUTHORIZED` for missing/invalid/expired access JWT or
  a user no longer found.

### 2.11 Update current account profile

- **Method:** `PATCH`
- **URL:** `{{baseUrl}}/api/v1/account/me`
- **Authentication required:** Yes; Bearer access token.
- **Headers:** `Accept: application/json`, `Content-Type: application/json`,
  `Authorization: Bearer <accessToken>`
- **Cookies/query/path parameters:** None
- **Request body:** `fullName` is optional; if supplied, it must be a string
  of 2–150 characters. The DTO permits `{}`.

  ```json
  {
    "fullName": "Rana H."
  }
  ```

- **Success:** HTTP `200 OK`; same profile shape as `GET /account/me`, with
  the updated name:

  ```json
  {
    "data": {
      "id": "493c4d92-e994-4c0f-b4f3-a47c83266c6f",
      "fullName": "Rana H.",
      "phone": "+963912345678",
      "status": "ACTIVE",
      "phoneVerifiedAt": "2026-11-29T12:15:00.000Z",
      "provider": {
        "userId": "493c4d92-e994-4c0f-b4f3-a47c83266c6f"
      }
    }
  }
  ```
- **Errors:** HTTP `400 VALIDATION_ERROR` for invalid/unknown fields; HTTP
  `401 UNAUTHORIZED` for an invalid access token or missing user.

### 2.12 List current user's addresses

- **Method:** `GET`
- **URL:** `{{baseUrl}}/api/v1/account/addresses`
- **Authentication required:** Yes; Bearer access token.
- **Headers:** `Accept: application/json`,
  `Authorization: Bearer <accessToken>`
- **Cookies/query/path parameters:** None; no request body.
- **Success:** HTTP `200 OK`; the `data` value is an array:

  ```json
  {
    "data": [
      {
        "id": "7ffb4475-df5d-4c9f-b2d0-d139cbf3f741",
        "userId": "493c4d92-e994-4c0f-b4f3-a47c83266c6f",
        "addressType": "HOME",
        "label": "Home",
        "recipientName": null,
        "recipientPhone": null,
        "country": null,
        "city": "Damascus",
        "area": "Abu Rummaneh",
        "street": "Al-Jalaa Street",
        "building": null,
        "floor": null,
        "apartment": null,
        "latitude": null,
        "longitude": null,
        "additionalDirections": null,
        "isDefault": true,
        "createdAt": "2026-11-29T12:20:00.000Z"
      }
    ]
  }
  ```

- **Errors:** HTTP `401 UNAUTHORIZED` for missing/invalid/expired access JWT.

### 2.13 Create an address

- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/account/addresses`
- **Authentication required:** Yes; Bearer access token.
- **Headers:** `Accept: application/json`, `Content-Type: application/json`,
  `Authorization: Bearer <accessToken>`
- **Cookies/query/path parameters:** None
- **Request body:**

  ```json
  {
    "addressType": "HOME",
    "label": "Home",
    "city": "Damascus",
    "area": "Abu Rummaneh",
    "street": "Al-Jalaa Street",
    "isDefault": true
  }
  ```

- **Fields:**
  - `city` — required string, 2–100 characters.
  - `area` — required string, 2–150 characters.
  - `addressType` — optional enum `HOME`, `WORK`, `OTHER`; defaults to
    `OTHER`.
  - `label` — optional string, maximum 100 characters.
  - `street` — optional string, maximum 200 characters.
  - `isDefault` — optional boolean; defaults to `false`. Setting it to
    `true` clears the current user's other default address.
- **Success:** HTTP `201 Created`; response is an `AddressEntity`. Fields not
  supplied by this DTO (for example recipient details, building, coordinates,
  and directions) are not writable through this endpoint.

  ```json
  {
    "data": {
      "id": "7ffb4475-df5d-4c9f-b2d0-d139cbf3f741",
      "userId": "493c4d92-e994-4c0f-b4f3-a47c83266c6f",
      "addressType": "HOME",
      "label": "Home",
      "recipientName": null,
      "recipientPhone": null,
      "country": null,
      "city": "Damascus",
      "area": "Abu Rummaneh",
      "street": "Al-Jalaa Street",
      "building": null,
      "floor": null,
      "apartment": null,
      "latitude": null,
      "longitude": null,
      "additionalDirections": null,
      "isDefault": true,
      "createdAt": "2026-11-29T12:20:00.000Z"
    }
  }
  ```

- **Errors:** HTTP `400 VALIDATION_ERROR`; HTTP `401 UNAUTHORIZED`.

### 2.14 Update an address

- **Method:** `PATCH`
- **URL:** `{{baseUrl}}/api/v1/account/addresses/{{addressId}}`
- **Authentication required:** Yes; Bearer access token and address ownership.
- **Headers:** `Accept: application/json`, `Content-Type: application/json`,
  `Authorization: Bearer <accessToken>`
- **Path parameters:** `addressId` — required address identifier; use the UUID
  returned by the address API. The controller does not attach an explicit
  UUID validation pipe to this parameter.
- **Request body:** Uses the same `AddressInput` DTO as create. Despite the
  `PATCH` method, `city` and `area` are required; all other listed fields are
  optional.

  ```json
  {
    "city": "Damascus",
    "area": "Malki",
    "street": "Al-Mahdi Street",
    "isDefault": false
  }
  ```

- **Success:** HTTP `200 OK`; the updated address entity is returned in
  `data`:

  ```json
  {
    "data": {
      "id": "7ffb4475-df5d-4c9f-b2d0-d139cbf3f741",
      "userId": "493c4d92-e994-4c0f-b4f3-a47c83266c6f",
      "addressType": "HOME",
      "label": "Home",
      "recipientName": null,
      "recipientPhone": null,
      "country": null,
      "city": "Damascus",
      "area": "Malki",
      "street": "Al-Mahdi Street",
      "building": null,
      "floor": null,
      "apartment": null,
      "latitude": null,
      "longitude": null,
      "additionalDirections": null,
      "isDefault": false,
      "createdAt": "2026-11-29T12:20:00.000Z"
    }
  }
  ```
- **Errors:** HTTP `400 VALIDATION_ERROR`; HTTP `401 UNAUTHORIZED`; HTTP
  `403 FORBIDDEN` when the address does not exist or is not owned by the
  authenticated user.

### 2.15 Delete an address

- **Method:** `DELETE`
- **URL:** `{{baseUrl}}/api/v1/account/addresses/{{addressId}}`
- **Authentication required:** Yes; Bearer access token and address ownership.
- **Headers:** `Accept: application/json`,
  `Authorization: Bearer <accessToken>`
- **Path parameters:** `addressId` — required address identifier; use the UUID
  returned by the address API. The controller does not attach an explicit
  UUID validation pipe to this parameter.
- **Request body/query/cookies:** None
- **Success:** HTTP `200 OK`; the controller returns `void`, represented by
  the success interceptor as:

  ```json
  {
    "data": null
  }
  ```

- **Errors:** HTTP `401 UNAUTHORIZED`; HTTP `403 FORBIDDEN` when the address
  does not exist or is not owned by the authenticated user.

## 3. Complete user authentication workflows

### A. New registration and WhatsApp OTP verification

1. Send `POST /api/v1/auth/register` with `fullName`, `phone`, `password`,
   and `passwordConfirmation`.
2. The backend creates an unverified user, generates and hashes a six-digit
   OTP, and sends the OTP using GREEN-API `sendMessage`. The response contains
   the lifetime/cooldown, **not the OTP**.
3. The user reads the OTP from WhatsApp. Submit it with the same phone to
   `POST /api/v1/auth/verify-otp`.
4. On success, store `data.accessToken` for Bearer-authenticated requests and
   store `data.refreshToken` securely for refresh. The tokens are response
   values; no cookies are set.
5. If delivery fails after the account record is created, the user can retry
   with `POST /api/v1/auth/resend-otp` and `purpose: "REGISTER"`.

### B. Existing user login

1. Send `POST /api/v1/auth/login` with `phone` and `password`.
2. On HTTP `201`, retain `data.accessToken` and `data.refreshToken`.
3. Send `Authorization: Bearer <accessToken>` to protected account and
   Provider routes. Do not send the refresh token as Bearer authorization.

### C. Forgot password and reset

1. Send `POST /api/v1/auth/forgot-password` with the account phone.
2. For an eligible account, the backend sends the OTP to WhatsApp. Unknown
   phones receive the same generic response shape; no OTP is sent.
3. Submit the WhatsApp code to
   `POST /api/v1/auth/forgot-password/verify-otp`.
4. Pass `data.resetToken` from that response to
   `POST /api/v1/auth/reset-password`, together with the new password and
   confirmation.
5. On success, the reset token is consumed and active refresh sessions are
   revoked. Existing access tokens are not revoked individually and expire
   normally.

### D. Refresh and logout

1. When the access token expires, send `POST /api/v1/auth/refresh-token` with
   the current `refreshToken`.
2. Replace both stored tokens with `data.accessToken` and
   `data.refreshToken` from the response. The submitted refresh token is
   rotated/revoked.
3. To log out, send `POST /api/v1/auth/logout` with the access Bearer token
   and current refresh token in the body.
4. Discard both tokens in the client. The backend revokes the refresh token
   presented to logout; it does not blacklist the access JWT, which remains
   valid until its expiry.

## 4. Frontend integration guide

The following helper matches the API's `{ data: ... }` success and
`{ error: ... }` failure envelopes. `baseUrl` should be the backend origin,
not the `/api/v1` prefix.

```javascript
const baseUrl = "http://localhost:3000";

async function api(path, { method = "GET", body, accessToken } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error?.message ?? "Request failed");
    error.status = response.status;
    error.code = payload.error?.code;
    error.details = payload.error?.details;
    throw error;
  }
  return payload.data;
}

// 1. Signup: the OTP is sent to WhatsApp; it is not returned here.
const registration = await api("/auth/register", {
  method: "POST",
  body: {
    fullName: "Rana Haddad",
    phone: "+963912345678",
    password: "KanzRental!2026",
    passwordConfirmation: "KanzRental!2026",
  },
});

// 2. Verify registration OTP; obtain the first session.
const verified = await api("/auth/verify-otp", {
  method: "POST",
  body: { phone: "+963912345678", otp: "418205" }, // replace with WhatsApp code
});
let accessToken = verified.accessToken;
let refreshToken = verified.refreshToken;

// 3. Resend a registration code, if the cooldown permits.
const resent = await api("/auth/resend-otp", {
  method: "POST",
  body: { phone: "+963912345678", purpose: "REGISTER" },
});

// 4. Login.
const loggedIn = await api("/auth/login", {
  method: "POST",
  body: { phone: "+963912345678", password: "KanzRental!2026" },
});
accessToken = loggedIn.accessToken;
refreshToken = loggedIn.refreshToken;

// 5. Request a password-reset code.
const resetRequested = await api("/auth/forgot-password", {
  method: "POST",
  body: { phone: "+963912345678" },
});

// 6. Verify password-reset OTP and receive the one-use reset token.
const resetVerified = await api("/auth/forgot-password/verify-otp", {
  method: "POST",
  body: { phone: "+963912345678", otp: "639184" }, // replace with WhatsApp code
});

// 7. Set the new password. This revokes active refresh-token sessions.
const passwordReset = await api("/auth/reset-password", {
  method: "POST",
  body: {
    resetToken: resetVerified.resetToken,
    password: "NewKanzPassword!2026",
    passwordConfirmation: "NewKanzPassword!2026",
  },
});

// 8. Refresh both tokens. Replace both old values with the returned values.
const refreshed = await api("/auth/refresh-token", {
  method: "POST",
  body: { refreshToken },
});
accessToken = refreshed.accessToken;
refreshToken = refreshed.refreshToken;

// 9. Logout (the access token is required; refreshToken is optional in the DTO).
const logout = await api("/auth/logout", {
  method: "POST",
  accessToken,
  body: { refreshToken },
});

// 10. Read current account profile.
const profile = await api("/account/me", { accessToken });

// 11. Update current account profile.
const updatedProfile = await api("/account/me", {
  method: "PATCH",
  accessToken,
  body: { fullName: "Rana H." },
});

// 12. List addresses.
const addresses = await api("/account/addresses", { accessToken });

// 13. Create an address.
const address = await api("/account/addresses", {
  method: "POST",
  accessToken,
  body: {
    addressType: "HOME",
    label: "Home",
    city: "Damascus",
    area: "Abu Rummaneh",
    street: "Al-Jalaa Street",
    isDefault: true,
  },
});

// 14. Update an owned address; city and area are required by the DTO.
const updatedAddress = await api(`/account/addresses/${address.id}`, {
  method: "PATCH",
  accessToken,
  body: {
    city: "Damascus",
    area: "Malki",
    street: "Al-Mahdi Street",
    isDefault: false,
  },
});

// 15. Delete an owned address.
const deletedAddress = await api(`/account/addresses/${address.id}`, {
  method: "DELETE",
  accessToken,
});

```

The snippets are independent request examples: use the appropriate variables
from the relevant preceding flow. Do not persist passwords or OTPs in
long-lived browser storage. Keep refresh tokens in the application's
appropriately protected storage strategy.

## 5. Postman collection

Import [`Kanz-Tools-Auth.postman_collection.json`](./Kanz-Tools-Auth.postman_collection.json)
into Postman. Set `baseUrl` to the backend origin. The collection includes
requests for 15 authentication and account routes and variables for the access
token, refresh token, reset token, phone, OTP, and address ID. OTP values must
be entered from WhatsApp manually; the API does not expose them. These are
collection-variable defaults; a Postman environment using the same variable
names can override them.

## 6. API summary table

| Endpoint | Method | Full URL | Access | Purpose |
|---|---:|---|---|---|
| Register / send registration OTP | POST | `{{baseUrl}}/api/v1/auth/register` | Public | Create an account and request a WhatsApp registration OTP |
| Verify registration OTP | POST | `{{baseUrl}}/api/v1/auth/verify-otp` | Public | Verify phone and issue session tokens |
| Resend OTP | POST | `{{baseUrl}}/api/v1/auth/resend-otp` | Public | Request registration or password-reset OTP |
| Login | POST | `{{baseUrl}}/api/v1/auth/login` | Public | Authenticate with phone/password |
| Forgot password | POST | `{{baseUrl}}/api/v1/auth/forgot-password` | Public | Request password-reset OTP |
| Verify password-reset OTP | POST | `{{baseUrl}}/api/v1/auth/forgot-password/verify-otp` | Public | Exchange reset OTP for reset token |
| Reset password | POST | `{{baseUrl}}/api/v1/auth/reset-password` | Public | Change password using reset token |
| Refresh tokens | POST | `{{baseUrl}}/api/v1/auth/refresh-token` | Public | Rotate opaque refresh token and issue access JWT |
| Logout | POST | `{{baseUrl}}/api/v1/auth/logout` | Protected | Revoke supplied refresh token |
| Get current profile | GET | `{{baseUrl}}/api/v1/account/me` | Protected | Read current account summary |
| Update current profile | PATCH | `{{baseUrl}}/api/v1/account/me` | Protected | Update account full name |
| List addresses | GET | `{{baseUrl}}/api/v1/account/addresses` | Protected | List addresses belonging to current user |
| Create address | POST | `{{baseUrl}}/api/v1/account/addresses` | Protected | Add an address |
| Update address | PATCH | `{{baseUrl}}/api/v1/account/addresses/{{addressId}}` | Protected + owner | Update an owned address |
| Delete address | DELETE | `{{baseUrl}}/api/v1/account/addresses/{{addressId}}` | Protected + owner | Delete an owned address |

## 7. Admin and employee management

All paths below start with /api/v1. Send Authorization: Bearer with an access JWT. Admin account routes require SUPER_ADMIN and admin.accounts.manage. Employee routes require ADMIN or SUPER_ADMIN and admin.employees.manage. An ADMIN receives 403 on every Admin account operation.

| Method and path | Request | Success |
|---|---|---|
| GET /admin/admins | Collection query below | 200 with a cursor page of Admin accounts |
| POST /admin/admins | fullName, phone, password | 201 with the new Admin account |
| GET /admin/admins/{id} | Admin user UUID | 200 with the Admin account |
| PATCH /admin/admins/{id} | Optional fullName and status (ACTIVE or SUSPENDED) | 200 with the updated account |
| DELETE /admin/admins/{id} | Admin user UUID | 204 with an empty body. Soft-deletes the account. |
| GET /admin/employees | Collection query below | 200 with a cursor page of employee records |
| POST /admin/employees | userId, employeeCode, optional jobTitle and isActive | 201 with the employee record |
| GET /admin/employees/{id} | Employee profile UUID | 200 with the employee record |
| PATCH /admin/employees/{id} | Optional employeeCode, jobTitle and isActive | 200 with the updated employee record |
| DELETE /admin/employees/{id} | Employee profile UUID | 204 with an empty body. Deactivates the profile and retains task history. |

### Collection requests

Start without a cursor. Read the items from data.items and send data.nextCursor unchanged as the cursor for the next request, with the same search and filters. A null nextCursor ends the list. The limit defaults to 25 and accepts integers from 1 to 100. Pagination orders by ascending UUID and returns a stable sequence for unchanged data. Restart the list when changing filters. Clients should reset any cached raw-array handling for these two collection routes.

Admin search matches a case-insensitive literal substring of fullName or phone. The optional status filter accepts ACTIVE or SUSPENDED. Employee search matches a case-insensitive literal substring of employeeCode or jobTitle. Employee isActive accepts true or false, and jobTitle is a case-insensitive exact match. Employee filters combine with each other and search. Percent, underscore and exclamation mark in search are literal characters. URL-encode query values.

```json
{
  "data": {
    "items": [],
    "nextCursor": null
  }
}
```

### Body and lifecycle behavior

- An Admin account response contains id, fullName, phone, status, and nullable phoneVerifiedAt. Employee responses contain id, userId, employeeCode, nullable jobTitle, isActive, createdAt, and updatedAt. Single-record responses use the data envelope.
- Admin names and phones are trimmed. Names must be 2–150 characters, and phones use international format. Passwords must be at least 12 characters and fit in 72 UTF-8 bytes. A new Admin verifies their phone using the existing registration resend and OTP verification routes.
- Employee creation requires an existing non-privileged user's UUID and a nonblank employeeCode of at most 50 characters. The code is stored verbatim and uniqueness is case-sensitive. jobTitle is trimmed, accepts 1–100 characters, or can be set to null. isActive is a boolean and defaults to true on creation. PATCH does not accept userId. Roles and permissions cannot be supplied in either management API.
- Suspending or deleting an Admin invalidates their previously issued access JWTs and refresh tokens. Reactivation requires fresh login. Admin management excludes SUPER_ADMIN targets. Employee management hides records linked to ADMIN or SUPER_ADMIN. Deactivation removes employee-only authorization and preserves other rights the linked account currently has.
- Errors use the standard error envelope. Expect 400 for invalid input or cursor, 401 for missing or ineligible bearer authentication, 403 for insufficient grants or prohibited employee creation targets, and 404 for missing or hidden records. Duplicate phone, employee code or employee user links return 409. A password exceeding bcrypt's byte limit returns 422. Missing role configuration can return 503.

The Postman collection includes all ten management operations. Supply test-only values for the relevant bearer token, record IDs and Admin credentials using local variables. The employee requests default to the ADMIN token and can also use the SUPER_ADMIN token. Use the returned cursor when testing the next page.

### Retired Provider workflow

The POST /providers/profile route is unavailable. Current-account responses preserve an existing owner's userId as the only field in the provider object.
