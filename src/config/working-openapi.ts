import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';

const text: SchemaObject = { type: 'string' };
const integer: SchemaObject = { type: 'integer' };
const flag: SchemaObject = { type: 'boolean' };
const uuid: SchemaObject = { type: 'string', format: 'uuid' };
const date: SchemaObject = { type: 'string', format: 'date-time' };
const nullable = (schema: SchemaObject): SchemaObject => ({ anyOf: [schema, { type: 'null' }] });
const nullableText = nullable(text);
const phone: SchemaObject = { type: 'string', pattern: '^\\+[1-9]\\d{7,14}$', description: 'Trimmed before validation.' };
const opaque: SchemaObject = { type: 'string', pattern: '^[A-Za-z0-9_-]{64}$', writeOnly: true };
const password: SchemaObject = { ...text, minLength: 12, maxLength: 72, writeOnly: true, description: 'At most 72 UTF-8 bytes.' };
const name: SchemaObject = { ...text, minLength: 2, maxLength: 150 };
const otp: SchemaObject = { ...text, pattern: '^\\d{6}$', writeOnly: true };
const addressType: SchemaObject = { ...text, enum: ['HOME', 'WORK', 'OTHER'] };
const addressFields: Record<string, SchemaObject> = {
  addressType, label: { ...nullableText, maxLength: 100 },
  city: { ...text, minLength: 2, maxLength: 100 }, area: { ...text, minLength: 2, maxLength: 150 },
  street: { ...nullableText, maxLength: 200 }, isDefault: flag,
};

function shape(properties: NonNullable<SchemaObject['properties']>, required = Object.keys(properties)): SchemaObject {
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

const schemas = {
  WorkingApiError: shape({ error: shape({ code: text, message: text, details: {} }) }),
  OtpSubmission: shape({ phone, otp }),
  PhoneSubmission: shape({ phone }),
  RegisterBody: shape({ phone, fullName: name, password, passwordConfirmation: password }),
  LoginBody: shape({ phone, password: { ...text, minLength: 1, maxLength: 72, writeOnly: true } }),
  ResendBody: shape({ phone, purpose: { ...text, enum: ['REGISTER', 'PASSWORD_RESET'] } }),
  RefreshBody: shape({ refreshToken: opaque }),
  ResetPasswordBody: shape({ resetToken: opaque, password, passwordConfirmation: password }),
  LogoutBody: shape({ refreshToken: opaque }, []),
  ProfilePatch: shape({ fullName: nullable(name) }, []),
  AddressCreate: shape({ ...addressFields, addressType: { ...addressType, default: 'OTHER' },
    isDefault: { ...flag, default: false } }, ['city', 'area']),
  AddressPatch: shape(addressFields, []),
  OtpIssuance: shape({ message: text, expiresIn: integer, resendAvailableIn: integer }),
  SessionPair: shape({ accessToken: text, refreshToken: text, expiresIn: integer, refreshExpiresIn: integer }),
  ResetGrant: shape({ resetToken: text, expiresIn: integer }),
  PasswordResetResult: shape({ revokedSessions: integer }),
  LogoutResult: shape({ loggedOut: flag }),
  AccountProfile: shape({ id: uuid, fullName: text, phone, status: { ...text, enum: ['ACTIVE', 'SUSPENDED', 'DELETED'] },
    phoneVerifiedAt: nullable(date), provider: { anyOf: [shape({ userId: uuid }), { type: 'null' }] } }),
  AddressRecord: shape({ id: uuid, userId: uuid, ...addressFields, createdAt: date,
    recipientName: nullableText, recipientPhone: nullableText, country: nullableText, building: nullableText,
    floor: nullableText, apartment: nullableText, latitude: nullableText, longitude: nullableText,
    additionalDirections: nullableText }),
  HealthStatus: shape({ status: { ...text, enum: ['ok'] }, postgres: { ...text, enum: ['up'] }, redis: { ...text, enum: ['up'] } }),
};

const reference = (name: keyof typeof schemas) => ({ $ref: '#/components/schemas/' + name });
interface Contract {
  description: string;
  status: number;
  response: keyof typeof schemas | null;
  errors: Record<number, string>;
  body?: keyof typeof schemas;
  protected?: true;
  array?: true;
}
const invalid = 'VALIDATION_ERROR or BAD_REQUEST';
const unauthorized = 'UNAUTHORIZED';
const throttle = 'RATE_LIMITED';
const busy = 'AUTH_RATE_LIMIT_UNAVAILABLE';
const invalidOtp = 'OTP_INVALID, OTP_EXPIRED or OTP_ATTEMPTS_EXCEEDED';
const contracts: Record<string, Contract> = {
  'post /auth/register': { description: 'Create an unverified Client account, then submit its registration OTP.', status: 201, response: 'OtpIssuance', body: 'RegisterBody',
    errors: { 400: invalid, 409: 'PHONE_ALREADY_REGISTERED', 422: 'PASSWORD_MISMATCH', 429: throttle, 503: busy + ', OTP_DELIVERY_FAILED or SERVICE_UNAVAILABLE' } },
  'post /auth/verify-otp': { description: 'Consume a registration OTP for an active account and start a session.', status: 201, response: 'SessionPair', body: 'OtpSubmission',
    errors: { 400: invalid, 422: invalidOtp, 429: throttle, 503: busy + ' or SERVICE_UNAVAILABLE' } },
  'post /auth/resend-otp': { description: 'Request another registration or password-recovery OTP. Cooldown may suppress delivery.', status: 201, response: 'OtpIssuance', body: 'ResendBody',
    errors: { 400: invalid, 429: throttle, 503: busy + ', OTP_DELIVERY_FAILED or SERVICE_UNAVAILABLE' } },
  'post /auth/login': { description: 'Authenticate an active account with a verified phone and the current password.', status: 201, response: 'SessionPair', body: 'LoginBody',
    errors: { 400: invalid, 401: 'INVALID_CREDENTIALS', 403: 'PHONE_NOT_VERIFIED or ACCOUNT_DISABLED', 429: throttle, 503: busy + ' or SERVICE_UNAVAILABLE' } },
  'post /auth/forgot-password': { description: 'Request a recovery OTP. The generic response does not confirm account eligibility or delivery.', status: 201, response: 'OtpIssuance', body: 'PhoneSubmission',
    errors: { 400: invalid, 429: throttle, 503: busy } },
  'post /auth/forgot-password/verify-otp': { description: 'Consume a recovery OTP for an active account and issue an expiring reset grant.', status: 201, response: 'ResetGrant', body: 'OtpSubmission',
    errors: { 400: invalid, 422: invalidOtp, 429: throttle, 503: busy } },
  'post /auth/reset-password': { description: 'Consume a live reset grant, change the password, and revoke refresh sessions.', status: 201, response: 'PasswordResetResult', body: 'ResetPasswordBody',
    errors: { 400: invalid, 422: 'PASSWORD_MISMATCH or RESET_TOKEN_INVALID', 429: throttle, 503: busy } },
  'post /auth/refresh-token': { description: 'Rotate an opaque refresh token. Reuse of an unexpired revoked token revokes its family.', status: 201, response: 'SessionPair', body: 'RefreshBody',
    errors: { 400: invalid, 401: 'REFRESH_TOKEN_INVALID, REFRESH_TOKEN_EXPIRED, REFRESH_TOKEN_REUSE or ACCOUNT_DISABLED', 503: 'SERVICE_UNAVAILABLE' } },
  'post /auth/logout': { description: 'Revoke the refresh family selected by an owned live credential. An omitted or ineligible credential is a no-op.', status: 201, response: 'LogoutResult', body: 'LogoutBody', protected: true,
    errors: { 400: invalid, 401: unauthorized } },
  'get /account/me': { description: 'Read the authenticated account and any linked Provider ID.', status: 200, response: 'AccountProfile', protected: true, errors: { 401: unauthorized } },
  'patch /account/me': { description: 'Update the current account name. Omitted or null fullName leaves the name unchanged.', status: 200, response: 'AccountProfile', body: 'ProfilePatch', protected: true,
    errors: { 400: invalid, 401: unauthorized } },
  'get /account/addresses': { description: 'Return all addresses owned by the authenticated account.', status: 200, response: 'AddressRecord', protected: true, array: true, errors: { 401: unauthorized } },
  'post /account/addresses': { description: 'Create an address owned by the current account. Setting isDefault clears its previous default.', status: 201, response: 'AddressRecord', body: 'AddressCreate', protected: true,
    errors: { 400: invalid, 401: unauthorized, 403: 'FORBIDDEN' } },
  'patch /account/addresses/{addressId}': { description: 'Patch an owned address. An unknown or foreign UUID returns 403.', status: 200, response: 'AddressRecord', body: 'AddressPatch', protected: true,
    errors: { 400: invalid, 401: unauthorized, 403: 'FORBIDDEN' } },
  'delete /account/addresses/{addressId}': { description: 'Delete an owned address without selecting a replacement default.', status: 200, response: null, protected: true,
    errors: { 400: invalid, 401: unauthorized, 403: 'FORBIDDEN' } },
  'get /health': { description: 'Check PostgreSQL and Redis connectivity.', status: 200, response: 'HealthStatus', errors: { 503: 'SERVICE_UNAVAILABLE with PostgreSQL and Redis states' } },
};

function useOpenApi31(value: object): void {
  const entry = value as Record<string, unknown>;
  if (entry.nullable === true && typeof entry.type === 'string') {
    entry.type = [entry.type, 'null'];
    if (Array.isArray(entry.enum) && !entry.enum.includes(null)) entry.enum = [...entry.enum, null];
    delete entry.nullable;
  }
  for (const child of Object.values(entry)) {
    if (child && typeof child === 'object') useOpenApi31(child);
  }
}

export function createWorkingSwagger(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder().setTitle('Kanz Tools Working API')
    .setDescription('Registered Kanz Tools HTTP API operations').setVersion('1.1.0')
    .setOpenAPIVersion('3.1.0').addBearerAuth().build();
  const doc = SwaggerModule.createDocument(app, config);
  const models = doc.components?.schemas;
  if (models) {
    Object.assign(models, schemas);
    for (const name of ['CreateAdminRequest', 'UpdateAdminRequest', 'CreateEmployeeRequest', 'UpdateEmployeeRequest']) {
      if (models[name]) Object.assign(models[name], { additionalProperties: false });
    }
    delete models.ManagementErrorResponse;
    delete models.ManagementErrorDetails;
  }
  for (const [signature, contract] of Object.entries(contracts)) {
    const [method, path] = signature.split(' ') as ['get' | 'post' | 'patch' | 'delete', string];
    const operation = doc.paths['/api/v1' + path]?.[method];
    if (!operation) continue;
    operation.tags = [path.startsWith('/auth/') ? 'Authentication' : path.includes('/addresses') ? 'Addresses'
      : path.startsWith('/account/') ? 'Account' : 'Health'];
    operation.summary = contract.description;
    operation.security = contract.protected ? [{ bearer: [] }] : [];
    if (contract.body) {
      operation.requestBody = { required: contract.body !== 'LogoutBody' && contract.body !== 'ProfilePatch',
        content: { 'application/json': { schema: reference(contract.body) } } };
    }
    if (path.includes('{addressId}')) {
      operation.parameters = [{ in: 'path', name: 'addressId', required: true, schema: uuid }];
    }
    const data: SchemaObject | ReturnType<typeof reference> = contract.response
      ? contract.array ? { type: 'array', items: reference(contract.response) } : reference(contract.response)
      : { type: 'null' };
    operation.responses = {
      [contract.status]: { description: 'Success', content: { 'application/json': { schema: shape({ data }) } } },
      ...Object.fromEntries(Object.entries({ ...contract.errors, 500: 'INTERNAL_ERROR' }).map(([code, description]) => [
        code, { description, content: { 'application/json': { schema: reference('WorkingApiError') } } },
      ])),
    };
  }
  for (const [path, methods] of Object.entries(doc.paths)) {
    if (!path.startsWith('/api/v1/admin/')) continue;
    for (const operation of [methods.get, methods.post, methods.patch, methods.delete]) {
      if (!operation) continue;
      operation.responses['500'] = { description: 'INTERNAL_ERROR', content: { 'application/json': { schema: reference('WorkingApiError') } } };
      for (const [status, response] of Object.entries(operation.responses)) {
        if (response && Number(status) >= 400 && !('$ref' in response)) {
          response.content = { 'application/json': { schema: reference('WorkingApiError') } };
        }
      }
      for (const parameter of operation.parameters ?? []) {
        if (!('$ref' in parameter) && parameter.in === 'query' && parameter.name === 'limit') {
          parameter.schema = { type: 'integer', minimum: 1, maximum: 100, default: 25 };
        }
      }
    }
  }
  for (const methods of Object.values(doc.paths)) {
    for (const operation of [methods.get, methods.patch, methods.post, methods.delete]) {
      if (!/^(UnitsController|AdminUnitsController|EmployeesController|AdminAccountsController)_/.test(operation?.operationId ?? '') || !operation) continue;
      const identifiers = (operation.parameters ?? []).filter((parameter) =>
        !('$ref' in parameter) && parameter.in === 'path' && /^(unitId|requestId|employeeId|adminId)$/.test(parameter.name));
      if (!identifiers.length) continue;
      for (const parameter of identifiers) {
        if (!('$ref' in parameter)) parameter.schema = uuid;
      }
      const hidesResource = /^UnitsController_(update|retire|requestPriceChange)_/.test(operation.operationId ?? '');
      for (const [status, description] of Object.entries({
        400: invalid, 401: unauthorized, 403: hidesResource ? 'FORBIDDEN or unit unavailable to the caller' : 'FORBIDDEN',
        ...(hidesResource ? {} : { 404: 'Requested resource not found' }),
      })) {
        operation.responses[status] ??= { description, content: {
          'application/json': { schema: reference('WorkingApiError') },
        } };
      }
    }
  }
  useOpenApi31(doc);
  return doc;
}
