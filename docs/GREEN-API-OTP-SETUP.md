# GREEN-API WhatsApp OTP Setup

The backend sends registration and password-reset OTPs through GREEN-API's
`sendMessage` endpoint. OTPs are generated and verified only by the backend;
they are hashed in PostgreSQL and are never included in an API response.

## Configure credentials

1. Create or select a GREEN-API instance and connect its WhatsApp account.
2. Copy `.env.example` to `.env` if you do not already have a local `.env`.
3. Set the following backend-only values in `.env`:

   ```dotenv
   GREEN_API_URL=https://api.green-api.com
   GREEN_API_ID=your-instance-id
   GREEN_API_TOKEN=your-instance-token
   ```

   `GREEN_API_URL` must be the HTTPS API base URL, without an instance path,
   query, or credentials. Keep the instance ID and token out of frontend code,
   source control, screenshots, and client-side requests. `.env` is ignored by
   Git.

4. Keep `OTP_EXPIRATION_SECONDS=300`, `OTP_MAX_ATTEMPTS=5`,
   `PASSWORD_RESET_EXPIRATION_SECONDS=300`, and
   `PASSWORD_RESET_MAX_ATTEMPTS=5` for both OTP flows. Startup validation
   enforces these values.

## Run locally

```powershell
docker compose up -d postgres redis
npm ci
npm run build
npm run migration:run
npm run start:dev
```

The API is available under `/api/v1`. Registration sends the OTP as part of
`POST /api/v1/auth/register`; resend and password-reset codes use
`POST /api/v1/auth/resend-otp` and `POST /api/v1/auth/forgot-password`.
Verification remains on the existing OTP routes.

The API reports a delivery failure if the GREEN-API request fails, is rejected,
or does not return a message ID. GREEN-API acceptance confirms that the message
was accepted by its API; asynchronous WhatsApp delivery/read status callbacks
are not currently configured by this backend.

## Tests

Automated tests mock the GREEN-API HTTP boundary and do not send real WhatsApp
messages. Run the unit suite with `npm test -- --runInBand`. The database-backed
authentication E2E suite requires the PostgreSQL and Redis services above.
