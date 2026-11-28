import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomInt, createHash, randomUUID } from 'crypto';
import Redis from 'ioredis';
import { IsNull, Repository } from 'typeorm';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import {
  OtpChallengeEntity,
  PermissionEntity,
  RefreshTokenEntity,
  RoleEntity,
  RolePermissionEntity,
  UserRoleEntity,
} from './entities/auth.entities';
import { AddressEntity, UserEntity } from '../users/entities/users.entities';
import { ProviderEntity } from '../providers/entities/provider.entity';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { AccessTokenPayload } from './interfaces';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
}

export interface OtpIssuanceResult {
  message: string;
  expiresIn: number;
  resendAvailableIn: number;
  devOtp?: string;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(RoleEntity) private readonly roles: Repository<RoleEntity>,
    @InjectRepository(UserRoleEntity) private readonly userRoles: Repository<UserRoleEntity>,
    @InjectRepository(PermissionEntity) private readonly permissions: Repository<PermissionEntity>,
    @InjectRepository(RolePermissionEntity) private readonly rolePermissions: Repository<RolePermissionEntity>,
    @InjectRepository(OtpChallengeEntity) private readonly otp: Repository<OtpChallengeEntity>,
    @InjectRepository(RefreshTokenEntity) private readonly refreshTokens: Repository<RefreshTokenEntity>,
    @InjectRepository(ProviderEntity) private readonly providers: Repository<ProviderEntity>,
    @InjectRepository(EmployeeEntity) private readonly employees: Repository<EmployeeEntity>,
    @InjectRepository(AddressEntity) private readonly addresses: Repository<AddressEntity>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async register(input: { fullName: string; phone: string; password: string; passwordConfirmation: string }): Promise<OtpIssuanceResult> {
    if (input.password !== input.passwordConfirmation) {
      throw new UnprocessableEntityException({ code: 'PASSWORD_MISMATCH', message: 'Password confirmation does not match' });
    }
    const existing = await this.users.findOne({ where: { phone: input.phone } });
    if (existing) throw new ConflictException({ code: 'PHONE_ALREADY_REGISTERED', message: 'Phone number is already registered' });

    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await this.users.save(this.users.create({
      fullName: input.fullName,
      phone: input.phone,
      passwordHash,
      status: 'ACTIVE',
      phoneVerifiedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    await this.assignRole(user.id, 'CLIENT');
    return this.issueOtp(input.phone, 'REGISTRATION', user.id);
  }

  async verifyRegistrationOtp(phone: string, otp: string): Promise<AuthSession> {
    const user = await this.verifyOtp(phone, 'REGISTRATION', otp);
    user.phoneVerifiedAt = new Date();
    user.updatedAt = new Date();
    await this.users.save(user);
    return this.createSession(user);
  }

  async resendOtp(phone: string, purpose: 'REGISTER' | 'PASSWORD_RESET'): Promise<OtpIssuanceResult> {
    const normalizedPurpose = purpose === 'REGISTER' ? 'REGISTRATION' : 'PASSWORD_RESET';
    const user = await this.users.findOne({ where: { phone } });
    if (normalizedPurpose === 'PASSWORD_RESET' && !user) {
      return {
        message: 'OTP sent successfully',
        expiresIn: this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS'),
        resendAvailableIn: 0,
      };
    }
    if (normalizedPurpose === 'REGISTRATION' && !user) {
      return {
        message: 'OTP sent successfully',
        expiresIn: this.config.getOrThrow<number>('OTP_EXPIRATION_SECONDS'),
        resendAvailableIn: 0,
      };
    }
    return this.issueOtp(phone, normalizedPurpose, user?.id ?? null);
  }

  async login(phone: string, password: string): Promise<AuthSession> {
    await this.redisRateLimit(`auth:login:${phone}`, 10, 900);
    const user = await this.users.findOne({ where: { phone } });
    if (!user) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid phone number or password' });
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid phone number or password' });
    if (!user.phoneVerifiedAt) throw new ForbiddenException({ code: 'PHONE_NOT_VERIFIED', message: 'Phone number is not verified' });
    if (user.status !== 'ACTIVE') throw new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
    return this.createSession(user);
  }

  async forgotPassword(phone: string): Promise<OtpIssuanceResult> {
    const user = await this.users.findOne({ where: { phone } });
    if (!user) {
      return {
        message: 'OTP sent successfully',
        expiresIn: this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS'),
        resendAvailableIn: 0,
      };
    }
    return this.issueOtp(phone, 'PASSWORD_RESET', user.id);
  }

  async verifyPasswordResetOtp(phone: string, otp: string): Promise<{ resetToken: string; expiresIn: number }> {
    await this.verifyOtp(phone, 'PASSWORD_RESET', otp);
    const user = await this.users.findOne({ where: { phone } });
    if (!user) throw new UnauthorizedException({ code: 'OTP_INVALID', message: 'The OTP is invalid' });
    const resetToken = randomBytes(48).toString('base64url');
    const ttl = this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS');
    await this.otp.save(this.otp.create({
      userId: user.id,
      phone,
      purpose: 'PASSWORD_RESET',
      codeHash: this.hashSecret(resetToken),
      expiresAt: new Date(Date.now() + ttl * 1000),
      consumedAt: null,
      attemptCount: 0,
      createdAt: new Date(),
    }));
    return { resetToken, expiresIn: ttl };
  }

  async resetPassword(resetToken: string, password: string, confirmation: string): Promise<{ revokedSessions: number }> {
    if (password !== confirmation) {
      throw new UnprocessableEntityException({ code: 'PASSWORD_MISMATCH', message: 'Password confirmation does not match' });
    }
    const challenge = await this.otp.findOne({
      where: { purpose: 'PASSWORD_RESET', codeHash: this.hashSecret(resetToken) },
    }).catch(() => null);
    if (!challenge || challenge.expiresAt.getTime() <= Date.now() || challenge.consumedAt) {
      throw new UnprocessableEntityException({ code: 'RESET_TOKEN_INVALID', message: 'Reset token is invalid or expired' });
    }
    const user = await this.users.findOne({ where: { id: challenge.userId ?? undefined } });
    if (!user) throw new UnauthorizedException({ code: 'RESET_TOKEN_INVALID', message: 'Reset token is invalid' });

    challenge.consumedAt = new Date();
    await this.otp.save(challenge);
    user.passwordHash = await bcrypt.hash(password, 12);
    user.updatedAt = new Date();
    await this.users.save(user);
    const result = await this.refreshTokens.createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('user_id = :userId AND revoked_at IS NULL', { userId: user.id })
      .execute();
    return { revokedSessions: result.affected ?? 0 };
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    const hash = this.hashSecret(refreshToken);
    const stored = await this.refreshTokens.findOne({ where: { tokenHash: hash } });
    if (!stored) throw new UnauthorizedException({ code: 'REFRESH_TOKEN_INVALID', message: 'Refresh token is invalid or expired' });
    if (stored.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException({ code: 'REFRESH_TOKEN_EXPIRED', message: 'Refresh token has expired' });
    if (stored.revokedAt) {
      await this.refreshTokens.createQueryBuilder()
        .update()
        .set({ revokedAt: new Date() })
        .where('family_id = :familyId', { familyId: stored.familyId })
        .execute();
      throw new UnauthorizedException({ code: 'REFRESH_TOKEN_REUSE', message: 'Refresh-token reuse detected' });
    }

    const user = await this.users.findOne({ where: { id: stored.userId } });
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
    const session = await this.createSession(user, stored.familyId);
    await this.refreshTokens.update(stored.id, { revokedAt: new Date(), replacedBy: (await this.refreshTokens.findOne({ where: { tokenHash: this.hashSecret(session.refreshToken) } }))?.id ?? null });
    return session;
  }

  async logout(refreshToken?: string): Promise<{ loggedOut: boolean }> {
    if (!refreshToken) return { loggedOut: true };
    const stored = await this.refreshTokens.findOne({ where: { tokenHash: this.hashSecret(refreshToken) } });
    if (stored) await this.refreshTokens.update(stored.id, { revokedAt: new Date() });
    return { loggedOut: true };
  }

  async activateProvider(userId: string, businessName: string): Promise<ProviderEntity> {
    const existing = await this.providers.findOne({ where: { userId } });
    if (existing) return existing;
    return this.providers.save(this.providers.create({
      userId,
      businessName,
      isVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
  }

  async me(userId: string): Promise<Record<string, unknown>> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('UNAUTHENTICATED');
    const provider = await this.providers.findOne({ where: { userId } });
    return {
      id: user.id,
      fullName: user.fullName,
      phone: user.phone,
      status: user.status,
      phoneVerifiedAt: user.phoneVerifiedAt,
      provider: provider ? { id: provider.id, isVerified: provider.isVerified } : null,
    };
  }

  async updateProfile(userId: string, fullName?: string): Promise<Record<string, unknown>> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('UNAUTHENTICATED');
    if (fullName) user.fullName = fullName;
    user.updatedAt = new Date();
    await this.users.save(user);
    return this.me(userId);
  }

  async listAddresses(userId: string): Promise<AddressEntity[]> {
    return this.addresses.find({ where: { userId } });
  }

  async createAddress(userId: string, input: {
    addressType?: 'HOME' | 'WORK' | 'OTHER';
    label?: string;
    city: string;
    area: string;
    street?: string;
    isDefault?: boolean;
  }): Promise<AddressEntity> {
    if (input.isDefault) {
      await this.addresses.update({ userId }, { isDefault: false });
    }
    return this.addresses.save(this.addresses.create({
      userId,
      addressType: input.addressType ?? 'OTHER',
      label: input.label ?? null,
      city: input.city,
      area: input.area,
      street: input.street ?? null,
      isDefault: input.isDefault ?? false,
      createdAt: new Date(),
    }));
  }

  async updateAddress(userId: string, addressId: string, input: Partial<AddressEntity>): Promise<AddressEntity> {
    const address = await this.addresses.findOne({ where: { id: addressId, userId } });
    if (!address) throw new ForbiddenException('FORBIDDEN');
    if (input.isDefault) await this.addresses.update({ userId }, { isDefault: false });
    Object.assign(address, input);
    return this.addresses.save(address);
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    const address = await this.addresses.findOne({ where: { id: addressId, userId } });
    if (!address) throw new ForbiddenException('FORBIDDEN');
    await this.addresses.remove(address);
  }

  private async issueOtp(phone: string, purpose: 'REGISTRATION' | 'PASSWORD_RESET', userId: string | null): Promise<OtpIssuanceResult> {
    const cooldown = purpose === 'REGISTRATION'
      ? this.config.getOrThrow<number>('OTP_RESEND_COOLDOWN_SECONDS')
      : this.config.getOrThrow<number>('PASSWORD_RESET_RESEND_COOLDOWN_SECONDS');
    const ttl = purpose === 'REGISTRATION'
      ? this.config.getOrThrow<number>('OTP_EXPIRATION_SECONDS')
      : this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS');
    await this.redisRateLimit(`auth:otp:issue:${phone}:${purpose}`, 5, 3600);
    const cooldownKey = `auth:otp:cooldown:${phone}:${purpose}`;
    const existingCooldown = await this.redis.ttl(cooldownKey);
    if (existingCooldown > 0) {
      return {
        message: 'OTP resend cooldown active',
        expiresIn: ttl,
        resendAvailableIn: existingCooldown,
      };
    }
    const otp = randomInt(100000, 1000000).toString();
    await this.otp.update(
      { phone, purpose, consumedAt: IsNull() },
      { consumedAt: new Date() },
    );
    await this.otp.save(this.otp.create({
      userId,
      phone,
      purpose,
      codeHash: this.hashSecret(otp),
      expiresAt: new Date(Date.now() + ttl * 1000),
      consumedAt: null,
      attemptCount: 0,
      createdAt: new Date(),
    }));
    await this.redis.set(cooldownKey, '1', 'EX', cooldown);
    // Delivery is intentionally provider-integration-neutral in this phase.
    const devOtp =
      this.config.getOrThrow<string>('OTP_DELIVERY_MODE') === 'mock' &&
      this.config.getOrThrow<string>('NODE_ENV') !== 'production'
        ? otp
        : undefined;
    return {
      message: 'OTP sent successfully',
      expiresIn: ttl,
      resendAvailableIn: cooldown,
      ...(devOtp ? { devOtp } : {}),
    };
  }

  private async verifyOtp(phone: string, purpose: 'REGISTRATION' | 'PASSWORD_RESET', otp: string): Promise<UserEntity> {
    await this.redisRateLimit(`auth:otp:verify:${phone}:${purpose}`, 20, 900);
    const challenge = await this.otp.findOne({
      where: { phone, purpose, consumedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
    const maxAttempts = purpose === 'REGISTRATION'
      ? this.config.getOrThrow<number>('OTP_MAX_ATTEMPTS')
      : this.config.getOrThrow<number>('PASSWORD_RESET_MAX_ATTEMPTS');
    if (!challenge) throw new UnprocessableEntityException({ code: 'OTP_INVALID', message: 'The OTP is invalid' });
    if (challenge.expiresAt.getTime() <= Date.now()) throw new UnprocessableEntityException({ code: 'OTP_EXPIRED', message: 'The OTP has expired' });
    if (challenge.attemptCount >= maxAttempts) throw new UnprocessableEntityException({ code: 'OTP_ATTEMPTS_EXCEEDED', message: 'Too many OTP attempts' });
    if (challenge.codeHash !== this.hashSecret(otp)) {
      challenge.attemptCount += 1;
      await this.otp.save(challenge);
      if (challenge.attemptCount >= maxAttempts) {
        throw new UnprocessableEntityException({ code: 'OTP_ATTEMPTS_EXCEEDED', message: 'Too many OTP attempts' });
      }
      throw new UnprocessableEntityException({ code: 'OTP_INVALID', message: 'The OTP is invalid' });
    }
    challenge.consumedAt = new Date();
    await this.otp.save(challenge);
    const user = challenge.userId
      ? await this.users.findOne({ where: { id: challenge.userId } })
      : await this.users.findOne({ where: { phone } });
    if (!user) throw new UnprocessableEntityException({ code: 'OTP_INVALID', message: 'The OTP is invalid' });
    return user;
  }

  private async createSession(user: UserEntity, familyId?: string): Promise<AuthSession> {
    const roles = await this.roles
      .createQueryBuilder('role')
      .innerJoin(UserRoleEntity, 'ur', 'ur.role_id = role.id')
      .where('ur.user_id = :userId', { userId: user.id })
      .getMany();
    const roleNames = roles.map((role) => role.name);
    if (!roleNames.includes('CLIENT')) {
      await this.assignRole(user.id, 'CLIENT');
      roleNames.push('CLIENT');
    }
    const provider = await this.providers.findOne({ where: { userId: user.id } });
    const employee = await this.employees.findOne({ where: { userId: user.id } });
    const payload: AccessTokenPayload = {
      sub: user.id,
      roles: roleNames,
      permissions: await this.loadPermissions(roleNames),
      provider: Boolean(provider?.isVerified),
      employeeId: employee?.isActive ? employee.id : null,
    };
    const accessSeconds = this.config.getOrThrow<number>('ACCESS_TOKEN_EXPIRATION_SECONDS');
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: accessSeconds,
    });
    const refreshSeconds = this.config.getOrThrow<number>('REFRESH_TOKEN_EXPIRATION_SECONDS');
    const refreshToken = randomBytes(48).toString('base64url');
    const stored = await this.refreshTokens.save(this.refreshTokens.create({
      userId: user.id,
      tokenHash: this.hashSecret(refreshToken),
      familyId: familyId ?? randomUUID(),
      expiresAt: new Date(Date.now() + refreshSeconds * 1000),
      revokedAt: null,
      replacedBy: null,
      createdAt: new Date(),
    }));
    void stored;
    return { accessToken, refreshToken, expiresIn: accessSeconds, refreshExpiresIn: refreshSeconds };
  }

  private async assignRole(userId: string, roleName: 'CLIENT' | 'ADMIN' | 'EMPLOYEE'): Promise<void> {
    const role = await this.roles.findOne({ where: { name: roleName } });
    if (!role) throw new ServiceUnavailableException('ROLE_CONFIGURATION_MISSING');
    await this.userRoles.save(this.userRoles.create({ userId, roleId: role.id }));
  }

  private async loadPermissions(roleNames: string[]): Promise<string[]> {
    if (!roleNames.length) return [];
    const permissions = await this.permissions
      .createQueryBuilder('permission')
      .innerJoin(RolePermissionEntity, 'rp', 'rp.permission_id = permission.id')
      .innerJoin(RoleEntity, 'role', 'role.id = rp.role_id')
      .where('role.name IN (:...roleNames)', { roleNames })
      .getMany();
    return [...new Set(permissions.map((permission) => permission.name))];
  }

  private async redisRateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, windowSeconds);
    if (count > limit) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: 'Too many requests' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private hashSecret(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
