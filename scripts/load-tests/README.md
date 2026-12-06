# Kanz Tools Progressive Load Tests

Use one dedicated database: `kanz_load_test_test`. The scripts refuse every other database name, non-loopback database host, and non-loopback API base URL. The default API URL is `http://127.0.0.1:3001`.

The workload is based only on verified application routes and existing development fixtures. It uses all four `CLIENT` accounts declared by `developmentAccounts` and `businessDevelopmentAccounts` in `project/src/database/seeds/development-accounts.ts`:

- password login (once per VU; creates one authentication refresh-token record per VU)
- product listing (`GET /api/v1/products`)
- unit listing (`GET /api/v1/units`)
- cart retrieval (`GET /api/v1/cart`)
- account profile retrieval (`GET /api/v1/account/me`)
- availability checks (`POST /api/v1/availability/check`), whose service only queries unit and booking-block data

There are no cart, quote, order, booking, or payment writes in this workload. `GET /api/v1/cart` does create an active cart when none exists, so the runner first issues a read-only SQL preflight requiring an existing active cart for each of the four seeded CLIENT accounts. It refuses to run if any cart is missing; it never creates carts. Availability uses a stable fixture unit and valid, generated future dates; it does not assert that the unit is available, only that the response matches the verified contract.
## Pre-run setup

Set an isolated environment, migrate it, and seed it with the development business fixtures.

```powershell
$env:NODE_ENV = 'test'
$env:DATABASE_NAME = 'kanz_load_test_test'
$env:DEV_SEED_ENABLED = 'true'
$env:DEV_SEED_PASSWORD = '<12-to-72-character disposable password>'
$env:LOAD_TEST_PASSWORD = $env:DEV_SEED_PASSWORD
$env:DATABASE_HOST = '127.0.0.1'
$env:DATABASE_PORT = '5432'
$env:DATABASE_USER = 'kanz'
$env:DATABASE_PASSWORD = '<isolated test database password>'
$env:BASE_URL = 'http://127.0.0.1:3001'
```

The seeded CLIENT accounts must already have active carts. The runner verifies this condition with a read-only `psql` query. If the condition fails, stop and arrange test fixtures separately; the load script will not create or alter carts.

Start the API locally only after verifying its own `DATABASE_NAME=kanz_load_test_test`. Use the existing manual-test script if provider doubles and seed opt-in are configured. Its API port must be set to 3001:

```powershell
$env:PORT = '3001'
npm run start:manual
```

## Independently runnable stages

Run and review one stage, stop, and run the next stage only after review.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/load-tests/run-stage-5.ps1 -K6ExecutablePath C:\tools\k6\k6.exe
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/load-tests/run-stage-10.ps1 -K6ExecutablePath C:\tools\k6\k6.exe
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/load-tests/run-stage-25.ps1 -AllowHighLoad -K6ExecutablePath C:\tools\k6\k6.exe
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/load-tests/run-stage-50.ps1 -AllowHighLoad -K6ExecutablePath C:\tools\k6\k6.exe
```

`-K6ExecutablePath` accepts an existing portable k6 executable and does not install or download software. It is optional when k6 is already in `PATH`. The 25- and 50-VU wrappers require explicit `-AllowHighLoad`; they do not auto-run in the 5-VU or 10-VU wrapper.

The k6 script exports its JSON summary to `load-test-results/`. The Windows resource sampler exports a one-second CSV of free memory and peak working sets for Node.js, PostgreSQL, and Memurai if present.

## Safety

- Never set `DATABASE_NAME=kanz_tools`.
- Never run against a public or production hostname.
- The checkout uses only `ONLINE_MOCK`; it does not collect real funds.
- Checkout is replay-protected by a run- and iteration-specific idempotency key.
- Stop the stage if the host becomes unhealthy or if application checks/thresholds fail.
- 25 VUs and 50 VUs are not authorization to run; they remain manual, separately reviewed stages.
