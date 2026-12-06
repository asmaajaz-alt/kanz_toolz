# Kanz-Tools Backend

Kanz-Tools helps customers find and rent physical tools and gives operators a way to manage reservations, inventory, delivery, returns, and settlement. Owners can submit tools for publication and track earnings from provider-supplied units.

The backend is a NestJS 11 and TypeScript modular monolith. PostgreSQL and TypeORM persist rental and financial records. Redis supports authentication throttling. Modules cover identity, catalog and inventory, availability and checkout, fulfillment, payments and payouts, notifications, and administration. GREEN-API delivers WhatsApp OTPs, Sharp processes images, and optional Firebase Cloud Messaging delivers browser push.

## Repository guide

| Area | Entry points |
| --- | --- |
| Backend | [Source and module index](project/README.md) · [Project overview](PROJECT_OVERVIEW.md) |
| Design | [System architecture](system-design.svg) · [Database ERD](database-erd.svg) · [Roles and permissions](role-permission-design.svg) |
| API contract | [OpenAPI JSON](swagger.json) · [Frontend YAML](Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml) · [Postman collection](tests/fixtures/Kanz-Tools-Auth.postman_collection.json) |
| Evidence | [Testing](test/README.md) · [Performance optimization](PERFORMANCE_OPTIMIZATION.md) · [AI-assisted development](AI_TOOLS.md) |
| Automation | [CI/CD guide](ci-cd/README.md) · [GitHub Actions workflow](.github/workflows/ci.yml) |

## Local development

Use Node.js 22. Start development-only PostgreSQL and Redis using Docker Compose, then copy [.env.example](.env.example) to .env and configure the local service connections and required application inputs. Use an empty development database for the first migration run.

~~~sh
npm ci
docker compose up -d
npm run build
npm run migration:run
npm run start:dev
~~~

Browse /docs on the running API for Swagger UI. The versioned API uses /api/v1.

Use disposable PostgreSQL and Redis for the test commands. The [testing guide](test/testing.md) documents suite-specific setup.

~~~sh
npm run lint
npm test -- --runInBand
npm run test:e2e
npm run swagger:validate
~~~

GitHub Actions runs lint, Jest, the E2E subset, the build, migrations, and Swagger validation on pushes and pull requests. Deployment is manual.
