import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(process.cwd(), 'src');
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name.endsWith('.controller.ts')) files.push(path);
  }
}
walk(root);

function rolesFrom(block, last = false) {
  const all = [...block.matchAll(/@Roles\(([^)]*)\)/g)];
  const match = last ? all.at(-1) : all[0];
  if (!match) return [];
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
}

const paths = {};
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const starts = [...source.matchAll(/@Controller\(\{([\s\S]*?)\}\)\s*(?:@\w+\([^)]*\)\s*)*export class (\w+)/g)];
  starts.forEach((start, index) => {
    const base = start[1].match(/path:\s*'([^']*)'/)?.[1] ?? '';
    const className = start[2];
    const from = start.index + start[0].length;
    const to = starts[index + 1]?.index ?? source.length;
    const body = source.slice(from, to);
    const classRoles = rolesFrom(source.slice(Math.max(0, start.index - 500), start.index + start[0].length), true);
    const methodPattern = /@(Get|Post|Patch|Put|Delete)\(([^)]*)\)/g;
    let match;
    while ((match = methodPattern.exec(body))) {
      const after = body.slice(match.index, match.index + 1600);
      const before = body.slice(Math.max(0, match.index - 400), match.index);
      const handler = after.match(/\n[ \t]{2}(?:async\s+)?([A-Za-z]\w*)\(/);
      if (!handler) continue;
      const decorators = before.slice(before.lastIndexOf('\n\n') + 1) + after.slice(0, handler.index);
      const verb = [match[1], match[2]];
      const sub = verb[1].match(/'([^']*)'/)?.[1] ?? '';
      const joined = [base, sub].filter(Boolean).join('/');
      const url = '/api/v1/' + joined.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      const method = match[1].toLowerCase();
      const summary = decorators.match(/summary:\s*'((?:\\'|[^'])*)'/)?.[1] ?? handler[1];
      const managed = decorators.match(/ManagementOperation\(\s*'(admin|employee)'/);
      const roles = managed
        ? (managed[1] === 'admin' ? ['SUPER_ADMIN'] : ['ADMIN', 'SUPER_ADMIN'])
        : (rolesFrom(decorators).length ? rolesFrom(decorators) : classRoles);
      const isPublic = /@Public\(\)/.test(decorators);
      const signature = body.slice(match.index, match.index + 500);
      const parameters = [...url.matchAll(/\{([^}]+)\}/g)].map((item) => ({
        name: item[1], in: 'path', required: true, schema: { type: 'string', format: 'uuid' },
      }));
      if (/CursorQueryDto|AdminListQuery|EmployeeListQuery|@Query\(/.test(signature)) {
        parameters.push(
          { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        );
      }
      paths[url] ??= {};
      paths[url][method] = {
        operationId: `${className}_${handler[1]}`,
        summary,
        tags: [base.split('/')[0] || 'root'],
        security: isPublic ? [] : [{ bearer: [] }],
        parameters,
        responses: {
          '200': {
            description: 'JSON success is wrapped as { data }. Creates may use 201. A media GET can return the file bytes instead.',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
          },
          '400': { description: 'VALIDATION_ERROR or BAD_REQUEST', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '401': { description: 'UNAUTHORIZED', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '403': { description: 'FORBIDDEN', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
          '500': { description: 'INTERNAL_ERROR', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } } },
        },
        ...(roles.length ? { 'x-roles': roles } : {}),
        ...(isPublic ? { 'x-public': true } : {}),
      };
    }
  });
}

const document = {
  openapi: '3.1.0',
  info: {
    title: 'Kanz Tools API',
    version: '1.0.0',
    description: 'Paths, methods, roles, and the /api/v1 prefix come from the registered NestJS controllers. The success envelope and error envelope match ResponseEnvelopeInterceptor and AllExceptionsFilter. Richer request schemas for authentication and account routes are maintained in src/config/working-openapi.ts. This document was generated without starting the server because the application connects to PostgreSQL during startup and no .env was present.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      DataEnvelope: { type: 'object', required: ['data'], properties: { data: {} }, additionalProperties: false },
      ErrorEnvelope: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'details'],
            properties: { code: { type: 'string' }, message: { type: 'string' }, details: {} },
          },
        },
      },
    },
  },
  paths,
};

writeFileSync(join(process.cwd(), 'docs/submission/swagger.json'), JSON.stringify(document, null, 2));
const operations = Object.values(paths).reduce((count, item) => count + Object.keys(item).length, 0);
console.log(`paths ${Object.keys(paths).length} operations ${operations}`);
