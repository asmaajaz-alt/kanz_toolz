# Test guide

Jest discovers colocated specs under `project/src/` and standalone specs under `tests/`. Colocated specs use relative imports and, for migration checks, inspect adjacent source files. For full coverage details and limitations, see [Testing Structure](testing.md).

## Test types and locations

- **Unit and focused service tests:** `*.spec.ts` files beside the implementation under `project/src/`. These generally test behavior using mocks or repository doubles.
- **Integration and E2E-named tests:** Files matching `*.e2e.spec.ts` are located under `project/src/` and `tests/integration/`. The filename selects the `test:e2e` script; the files cover different scopes, including in-process HTTP tests and tests using real infrastructure.
- **Fixtures:** Postman collection under `tests/fixtures/`. It is a fixture, not an automatically executed Jest test.
- **Load tests:** k6 scripts under `scripts/load-tests/`; instructions are in [the load-test README](../scripts/load-tests/README.md).

## Commands

Run all Jest specs:

```sh
npm test -- --runInBand
```

Run specs selected by the E2E filename pattern:

```sh
npm run test:e2e
```

Run the notification ownership integration spec only:

```sh
npm test -- --runInBand tests/integration/notification-ownership.e2e.spec.ts
```

Some integration specs require PostgreSQL and/or Redis. Check the [Testing Structure](testing.md) guide for suite-specific requirements before running them.
