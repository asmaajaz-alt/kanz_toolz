# CI/CD

## GitHub Actions workflow

[CI workflow](../.github/workflows/ci.yml) defines one automated job on `ubuntu-latest`, triggered by `push` and `pull_request` without branch or path filters. PostgreSQL 16 Alpine and Redis 7 Alpine run as health-checked service containers. The runner checks out the source and sets up Node.js 22 with npm dependency caching.

| Step | What it does |
| --- | --- |
| `npm ci` | Installs from the lockfile. |
| `npm run lint` | Runs ESLint over `project/src/**/*.ts`. |
| `npm test -- --runInBand` | Runs Jest serially, including E2E specs. |
| `npm run test:e2e` | Runs the E2E-named subset again with Jest and Supertest where applicable. |
| `npm run build` | Compiles TypeScript with the Nest CLI into the runner's `dist/`. |
| `npm run migration:run:test` | Uses the compiled TypeORM data source to apply migrations to the CI PostgreSQL service. |
| `npm run swagger:validate` | Parses the checked-in frontend YAML under `Final-Deliverables/` and checks the OpenAPI version and paths. |

The workflow has no artifact upload, image build, release, approval or deployment job. Build output stays on the runner. [Scripts](../package.json) · [Nest build configuration](../nest-cli.json) · [Frontend API YAML](../Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml)

## Workflow environment

| Use | Variable names |
| --- | --- |
| Build and test runtime | `NODE_ENV`, `PORT` |
| Container setup | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` |
| PostgreSQL client | `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USER`, `DATABASE_PASSWORD`, `DATABASE_NAME` |
| Redis client | `REDIS_HOST`, `REDIS_PORT` |
| JWT | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ACCESS_TOKEN_EXPIRATION_SECONDS`, `REFRESH_TOKEN_EXPIRATION_SECONDS` |
| OTP and reset | `OTP_DELIVERY_MODE`, `OTP_EXPIRATION_SECONDS`, `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_ATTEMPTS`, `PASSWORD_RESET_EXPIRATION_SECONDS`, `PASSWORD_RESET_RESEND_COOLDOWN_SECONDS`, `PASSWORD_RESET_MAX_ATTEMPTS` |

The CI workflow includes `OTP_DELIVERY_MODE`, but the runtime sender does not use it to switch to a mock. The database-backed suite overrides the sender and supplies app boot fixtures in its setup. A direct application boot also needs inputs such as `OTP_HMAC_SECRET`, `OTP_OUTBOX_ENCRYPTION_KEY`, `GREEN_API_URL`, `GREEN_API_ID` and `GREEN_API_TOKEN`. [Validation rules](../project/src/config/env.validation.ts) · [Sender](../project/src/modules/auth/services/whatsapp-otp.sender.ts) · [Suite setup](../project/src/modules/auth/auth.database.e2e.spec.ts)

## Deployment and manual steps

[Docker Compose](../docker-compose.yml) provisions local PostgreSQL and Redis. The API itself runs separately. The repository provides `npm run build`, explicit `npm run migration:run` for a configured database and `npm run start:prod` for the compiled API. Runtime values must be supplied through the process environment or the local environment file as appropriate for each script. [.env.example](../.env.example) · [Scripts](../package.json)

The target host, routing, media volume, production secret management and rollback process are unverified.

## Local validation

The E2E contract test compares the runtime and served OpenAPI documents with the checked-in YAML and root JSON. It compares registered operations with Swagger and the Auth Postman collection, including multipart uploads. The synchronized contract has 110 paths and 139 operations. The standalone npm validation step checks YAML parsing, the version and the presence of paths. [Test results](../test/testing.md#validation-results) · [Contract test](../project/src/modules/auth/auth.database.e2e.spec.ts#L1759)

After an API contract change, refresh the frontend snapshot from the running API's `/docs-yaml` and serialize the same document as [swagger.json](../swagger.json), and update its matching Postman requests. Run `npm run test:e2e` to verify parity and `npm run swagger:validate` to check the checked-in YAML. [Frontend API YAML](../Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml) · [Auth Postman collection](../tests/fixtures/Kanz-Tools-Auth.postman_collection.json)

