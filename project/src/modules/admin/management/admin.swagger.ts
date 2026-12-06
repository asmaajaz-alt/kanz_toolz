import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtension, ApiExtraModels, ApiOperation, ApiParam, ApiProperty, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { Permissions, Roles } from '../../auth/auth.decorators';

export class AdminAccountView {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  fullName!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  phoneVerifiedAt!: Date | null;
}

export class EmployeeView {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  employeeCode!: string;

  @ApiProperty({ type: String, nullable: true })
  jobTitle!: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

class ManagementErrorDetails {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ description: 'Validation details when available.' })
  details!: unknown;
}

class ManagementErrorResponse {
  @ApiProperty({ type: ManagementErrorDetails })
  error!: ManagementErrorDetails;
}

const errorDescriptions: Record<number, string> = {
  400: 'Invalid request or cursor',
  401: 'Missing, invalid or ineligible access token',
  403: 'Insufficient role or permission, or a prohibited employee target',
  404: 'Record or linked user unavailable',
  409: 'Phone, employee code or employee user link already exists',
  422: 'Password exceeds the bcrypt byte limit',
  503: 'Required role configuration is unavailable',
};

export function ManagementOperation(
  resource: 'admin' | 'employee',
  summary: string,
  status: 200 | 201 | 204,
  model: Type<unknown>,
  errors: number[],
  list = false,
) {
  const admin = resource === 'admin';
  const roles = admin ? ['SUPER_ADMIN'] : ['ADMIN', 'SUPER_ADMIN'];
  const permission = admin ? 'admin.accounts.manage' : 'admin.employees.manage';
  const reference = { $ref: getSchemaPath(model) };
  const data = list ? {
    type: 'object',
    required: ['items', 'nextCursor'],
    properties: {
      items: { type: 'array', items: reference },
      nextCursor: { type: 'string', nullable: true },
    },
  } : reference;
  return applyDecorators(
    Roles(...roles),
    Permissions(permission),
    ApiOperation({ summary, description: [
      `Requires ${roles.join(' or ')} and ${permission}.`,
      list ? `Search matches ${admin ? 'name or phone' : 'employee code or job title'}. Results are ordered by ascending ID.` : '',
    ].filter(Boolean).join(' ') }),
    ApiExtension('x-roles', roles),
    ApiExtension('x-permission', permission),
    ApiExtraModels(ManagementErrorResponse),
    ...(!list && status !== 201 ? [ApiParam({ name: 'id', format: 'uuid' })] : []),
    ApiResponse(status === 204 ? { status, description: 'Completed successfully' } : {
      status, description: 'Success', schema: { type: 'object', required: ['data'], properties: { data } },
    }),
    ...[400, 401, 403, ...errors].map((code) => ApiResponse({
      status: code,
      description: errorDescriptions[code],
      schema: { $ref: getSchemaPath(ManagementErrorResponse) },
    })),
  );
}
