import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { UserEntity } from '../users/entities/users.entities';
import { ACCESS_TOKEN_ALGORITHM, AccessTokenPayload, accountRoles } from './interfaces';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedClaims = new Set(['sub', 'iat', 'exp', 'roles', 'permissions', 'employeeId', 'provider', 'authVersion']);

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService, @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      algorithms: [ACCESS_TOKEN_ALGORITHM],
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: Record<string, unknown>): Promise<AccessTokenPayload> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new UnauthorizedException('INVALID_ACCESS_TOKEN');
    }
    const { sub, iat, exp, roles, permissions, employeeId, provider, authVersion = 0 } = payload;
    const now = Math.floor(Date.now() / 1000);
    if (Object.keys(payload).some((key) => !allowedClaims.has(key))
      || typeof sub !== 'string' || !uuid.test(sub)
      || typeof iat !== 'number' || !Number.isSafeInteger(iat) || iat <= 0 || iat > now
      || typeof exp !== 'number' || !Number.isSafeInteger(exp) || exp <= now || exp <= iat
      || !Array.isArray(roles) || !roles.every((role: unknown) => accountRoles.some((item) => item === role))
      || !Array.isArray(permissions) || !permissions.every((item: unknown) =>
        typeof item === 'string' && item.trim().length > 0 && item.length <= 100)
      || (employeeId !== null && (typeof employeeId !== 'string' || !uuid.test(employeeId)))
      || (provider !== undefined && typeof provider !== 'boolean')
      || typeof authVersion !== 'number' || !Number.isInteger(authVersion)
      || authVersion < 0 || authVersion > 2147483647) {
      throw new UnauthorizedException('INVALID_ACCESS_TOKEN');
    }

    // One statement gives the guards a consistent snapshot of current eligibility and grants.
    const [principal] = await this.users.query<AccessTokenPayload[]>(`
      SELECT u.id AS sub, e.id AS "employeeId",
        COALESCE(array_agg(DISTINCT r.name) FILTER (WHERE r.id IS NOT NULL), '{}') AS roles,
        COALESCE(array_agg(DISTINCT p.name) FILTER (WHERE p.id IS NOT NULL), '{}') AS permissions
      FROM users u
      LEFT JOIN employees e ON e.user_id = u.id AND e.is_active
      LEFT JOIN user_roles ur ON ur.user_id = u.id
      LEFT JOIN roles r ON r.id = ur.role_id AND (r.name <> 'EMPLOYEE' OR e.id IS NOT NULL)
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE u.id = $1 AND u.auth_version = $2 AND u.status = 'ACTIVE' AND u.phone_verified_at IS NOT NULL
      GROUP BY u.id, e.id
    `, [sub, authVersion]);
    if (!principal) throw new UnauthorizedException('ACCOUNT_INELIGIBLE');
    return principal;
  }
}
