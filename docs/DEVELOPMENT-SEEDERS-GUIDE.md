# Development seeders guide

The account seeder creates six phone/password test accounts and three employee profiles in a migrated disposable database. It marks the fixture phones verified and uses the same bcrypt password hashing as AuthService. It does not send WhatsApp messages. Role and permission definitions come from the existing migrations. Management authorization still uses the role grants currently stored in PostgreSQL.

## Source and commands

- [development-accounts.ts](../src/database/seeds/development-accounts.ts) contains fixture identities, the production guard, and the transactional write routine.
- [run-development-seeds.ts](../src/database/seeds/run-development-seeds.ts) is the CLI entry point. The [seed:dev npm script](../package.json) uses the compiled runner.
- [Role and permission seeds](../src/database/migrations/1790000000000-phase2-auth-integrity.ts) create the baseline roles. The [authorization migration](../src/database/migrations/1790000002000-auth-authorization.ts) adds SUPER_ADMIN and the management permissions.

Create an empty disposable PostgreSQL database before running the commands. The runner accepts an explicit development or test environment, opt-in, a loopback PostgreSQL host, and a database name matching `kanz_*_dev` or `kanz_*_test`. It refuses production mode before connecting.

The following PowerShell example targets a local database named `kanz_frontend_dev`. Connection credentials should come from your existing local configuration. Inject `DEV_SEED_PASSWORD` into the process through approved local secret handling before running the script. Use a nonblank test password of at least 12 characters and no more than 72 UTF-8 bytes.

```powershell
$env:NODE_ENV = 'development'
$env:DATABASE_HOST = '127.0.0.1'
$env:DATABASE_NAME = 'kanz_frontend_dev'
$env:DEV_SEED_ENABLED = 'true'
npm run build
npm run migration:run
npm run seed:dev
```

The seed command only needs PostgreSQL. Password login through the API also needs the running backend and its Redis instance. Start the local backend with the same database configuration. Import the Postman collection and use the Login request with a fixture phone.

## Fixture account identifiers

The login identifier is the phone number. The display name is provided for navigating test records.

| Phone | Display name | Roles | Employee profile |
|---|---|---|---|
| `+12025550101` | Development Client | CLIENT | — |
| `+12025550102` | Development Super Admin | CLIENT, SUPER_ADMIN | — |
| `+12025550103` | Development Admin | CLIENT, ADMIN | — |
| `+12025550104` | Development Delivery | CLIENT, EMPLOYEE | DEV-DELIVERY, DELIVERY, active |
| `+12025550105` | Development Technician | CLIENT, EMPLOYEE | DEV-TECHNICIAN, TECHNICIAN, active |
| `+12025550106` | Development Support | CLIENT, EMPLOYEE | DEV-SUPPORT, SUPPORT, inactive |

All six initial passwords are the value supplied privately at the first seed run. Obtain it from the person who provisioned the disposable environment or the local secret store. The repository and CLI output contain no recoverable seeded password. Seeded users can log in directly. The inactive support profile has no effective employee grants.

## Idempotency and reset

The runner uses fixed development UUIDs, unique phone numbers and employee codes, and a transaction protected by a PostgreSQL advisory lock. The first run creates six accounts. A repeated run skips existing matching fixture IDs. It preserves passwords and later changes such as suspension or employee deactivation. A conflicting fixture identity or unique phone/code causes a failure and rollback. Existing unrelated rows remain untouched.

For a clean reset, use a new disposable database and rerun migrations and the seeder. For cleanup, verify the exact database name and remove only the disposable database you created for the test. Give the backend a dedicated Redis instance for manual testing. The automated HTTP suite uses a unique Redis key prefix and deletes that namespace at teardown. A global Redis flush is unnecessary.

Production SUPER_ADMIN provisioning is a separate operator process. The development seeder is not a production provisioning tool.
