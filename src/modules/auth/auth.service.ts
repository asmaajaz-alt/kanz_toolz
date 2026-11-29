import {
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
import { DataSource, IsNull, Repository } from 'typeorm';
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
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { AccessTokenPayload } from './interfaces';
import { OtpOutboxService } from './otp-outbox.service';
import { UpdateOwnerDetailsRequest } from './dto/account.dto';

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
}

export interface OtpIssuanceResult {
  message: string;
  expiresIn: number;
  resendCooldownSeconds: number;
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
    @InjectRepository(EmployeeEntity) private readonly employees: Repository<EmployeeEntity>,
    @InjectRepository(AddressEntity) private readonly addresses: Repository<AddressEntity>,
    private readonly dataSource: DataSource,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly otpOutbox: OtpOutboxService,
  ) {}

  async register(input: { fullName: string; phone: string; password: string; passwordConfirmation: string }): Promise<OtpIssuanceResult> {
    if (input.password !== input.passwordConfirmation) {
      throw new UnprocessableEntityException({ code: 'PASSWORD_MISMATCH', message: 'Password confirmation does not match' });
    }
    const passwordHash = await bcrypt.hash(input.password, 12);
    await this.redisRateLimit(`auth:otp:issue:${input.phone}:REGISTRATION`, 5, 3600);
    const existing = await this.users.findOne({ where: { phone: input.phone } });
    if (existing) return this.genericOtpResult('REGISTRATION');

    try {
      const user = await this.users.save(this.users.create({
        fullName: input.fullName,
        phone: input.phone,
        passwordHash,
        status: 'ACTIVE',
        phoneVerifiedAt: null,
        businessName: null,
        businessDescription: null,
        businessCity: null,
        businessArea: null,
        businessStreet: null,
        bankName: null,
        bankAccountHolder: null,
        bankAccountNumber: null,
        ownerVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      await this.assignRole(user.id, 'CLIENT');
      return this.issueOtp(input.phone, 'REGISTRATION', user.id);
    } catch (error) {
      if (this.isUniqueViolation(error)) return this.genericOtpResult('REGISTRATION');
      throw error;
    }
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
    await this.redisRateLimit(`auth:otp:issue:${phone}:${normalizedPurpose}`, 5, 3600);
    const user = await this.users.findOne({ where: { phone } });
    if (!user || user.status !== 'ACTIVE') return this.genericOtpResult(normalizedPurpose);
    if (normalizedPurpose === 'REGISTRATION' && user.phoneVerifiedAt) {
      return this.genericOtpResult(normalizedPurpose);
    }
    return this.issueOtp(phone, normalizedPurpose, user.id);
  }

  async sendAccountVerificationOtp(userId: string): Promise<OtpIssuanceResult> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE' || user.phoneVerifiedAt) {
      throw new UnauthorizedException('ACCOUNT_NOT_ELIGIBLE_FOR_VERIFICATION');
    }
    await this.redisRateLimit(`auth:otp:issue:${user.phone}:REGISTRATION`, 5, 3600);
    return this.issueOtp(user.phone, 'REGISTRATION', user.id);
  }

  async login(phone: string, password: string): Promise<AuthSession> {
    await this.redisRateLimit(`auth:login:${phone}`, 10, 900);
    const user = await this.users.findOne({ where: { phone } });
    if (!user) {
      await bcrypt.compare(password, await this.dummyPasswordHash());
      throw this.invalidCredentials();
    }
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid || !user.phoneVerifiedAt || user.status !== 'ACTIVE') {
      throw this.invalidCredentials();
    }
    return this.createSession(user);
  }

  async forgotPassword(phone: string): Promise<OtpIssuanceResult> {
    await this.redisRateLimit(`auth:otp:issue:${phone}:PASSWORD_RESET`, 5, 3600);
    const user = await this.users.findOne({ where: { phone } });
    if (!user || user.status !== 'ACTIVE' || !user.phoneVerifiedAt) {
      return this.genericOtpResult('PASSWORD_RESET');
    }
    return this.issueOtp(phone, 'PASSWORD_RESET', user.id);
  }

  async verifyPasswordResetOtp(phone: string, otp: string): Promise<{ resetToken: string; expiresIn: number }> {
    await this.verifyOtp(phone, 'PASSWORD_RESET', otp);
    const user = await this.users.findOne({ where: { phone } });
    if (!user) throw this.invalidOtp();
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
    });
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
    const activeTokens = await this.refreshTokens.find({ where: { userId: user.id } });
    const now = new Date();
    const result = await this.refreshTokens.createQueryBuilder()
      .update()
      .set({ revokedAt: now, accessRevokedAt: now })
      .where('user_id = :userId AND revoked_at IS NULL', { userId: user.id })
      .execute();
    await Promise.all(activeTokens.map((token) => this.markAccessTokenRevoked(token)));
    return { revokedSessions: result.affected ?? 0 };
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    const hash = this.hashSecret(refreshToken);
    const stored = await this.refreshTokens.findOne({ where: { tokenHash: hash } });
    if (!stored) throw new UnauthorizedException({ code: 'REFRESH_TOKEN_INVALID', message: 'Refresh token is invalid or expired' });
    if (stored.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException({ code: 'REFRESH_TOKEN_EXPIRED', message: 'Refresh token has expired' });
    if (stored.revokedAt) {
      const familyTokens = await this.refreshTokens.find({ where: { familyId: stored.familyId } });
      await this.refreshTokens.createQueryBuilder()
        .update()
        .set({ revokedAt: new Date(), accessRevokedAt: new Date() })
        .where('family_id = :familyId', { familyId: stored.familyId })
        .execute();
      await Promise.all(familyTokens.map((token) => this.markAccessTokenRevoked(token)));
      throw new UnauthorizedException({ code: 'REFRESH_TOKEN_REUSE', message: 'Refresh-token reuse detected' });
    }

    const user = await this.users.findOne({ where: { id: stored.userId } });
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
    const session = await this.createSession(user, stored.familyId);
    await this.refreshTokens.update(stored.id, { revokedAt: new Date(), replacedBy: (await this.refreshTokens.findOne({ where: { tokenHash: this.hashSecret(session.refreshToken) } }))?.id ?? null });
    return session;
  }

  async logout(
    userId: string,
    accessToken: AccessTokenPayload,
    refreshToken?: string,
  ): Promise<{ loggedOut: boolean }> {
    const stored = await this.refreshTokens.findOne({
      where: { accessJti: accessToken.jti, userId },
    });
    if (!stored) throw new UnauthorizedException('INVALID_ACCESS_TOKEN');
    if (refreshToken && stored.tokenHash !== this.hashSecret(refreshToken)) {
      throw new ForbiddenException('REFRESH_TOKEN_SESSION_MISMATCH');
    }
    const now = new Date();
    const familyTokens = await this.refreshTokens.find({ where: { familyId: stored.familyId } });
    await this.refreshTokens.createQueryBuilder()
      .update()
      .set({ revokedAt: now, accessRevokedAt: now })
      .where('family_id = :familyId', { familyId: stored.familyId })
      .execute();
    await Promise.all(familyTokens.map((token) => this.markAccessTokenRevoked(token)));
    return { loggedOut: true };
  }

  async ensureAccessTokenActive(payload: AccessTokenPayload): Promise<void> {
    if (!payload.jti || !payload.exp) throw new UnauthorizedException('INVALID_ACCESS_TOKEN');
    const key = this.accessTokenKey(payload.jti);
    let cached: string | null;
    try {
      cached = await this.redis.get(key);
    } catch {
      throw new ServiceUnavailableException('AUTHENTICATION_TEMPORARILY_UNAVAILABLE');
    }
    if (cached === 'revoked') throw new UnauthorizedException('ACCESS_TOKEN_REVOKED');

    const token = await this.refreshTokens.findOne({ where: { accessJti: payload.jti } });
    if (
      !token ||
      token.userId !== payload.sub ||
      token.accessRevokedAt ||
      !token.accessExpiresAt ||
      token.accessExpiresAt.getTime() <= Date.now()
    ) {
      throw new UnauthorizedException('ACCESS_TOKEN_REVOKED');
    }
    const user = await this.users.findOne({
      where: { id: token.userId, status: 'ACTIVE' },
    });
    if (!user || !user.phoneVerifiedAt || user.deletedAt) {
      throw new UnauthorizedException('ACCOUNT_DISABLED');
    }
    if (cached === 'active') return;
    const ttl = Math.max(1, Math.ceil((token.accessExpiresAt.getTime() - Date.now()) / 1000));
    try {
      await this.redis.set(key, 'active', 'EX', ttl, 'NX');
      if (await this.redis.get(key) !== 'active') {
        throw new UnauthorizedException('ACCESS_TOKEN_REVOKED');
      }
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new ServiceUnavailableException('AUTHENTICATION_TEMPORARILY_UNAVAILABLE');
    }
  }

  async revokeUserSessions(userId: string): Promise<number> {
    const activeTokens = await this.refreshTokens.find({
      where: { userId, revokedAt: IsNull() },
    });
    const now = new Date();
    const result = await this.refreshTokens.createQueryBuilder()
      .update()
      .set({ revokedAt: now, accessRevokedAt: now })
      .where('user_id = :userId AND revoked_at IS NULL', { userId })
      .execute();
    await Promise.all(activeTokens.map((token) => this.markAccessTokenRevoked(token)));
    return result.affected ?? 0;
  }

  async me(userId: string): Promise<Record<string, unknown>> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('UNAUTHENTICATED');
    return {
      id: user.id,
      fullName: user.fullName,
      phone: user.phone,
      status: user.status,
      phoneVerifiedAt: user.phoneVerifiedAt,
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

  async ownerDetails(userId: string): Promise<Record<string, unknown>> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('UNAUTHENTICATED');
    return {
      businessName: user.businessName,
      businessDescription: user.businessDescription,
      businessCity: user.businessCity,
      businessArea: user.businessArea,
      businessStreet: user.businessStreet,
    };
  }

  async updateOwnerDetails(
    userId: string,
    input: UpdateOwnerDetailsRequest,
  ): Promise<Record<string, unknown>> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('UNAUTHENTICATED');
    if (input.businessName !== undefined) user.businessName = input.businessName.trim();
    if (input.businessDescription !== undefined) user.businessDescription = input.businessDescription.trim();
    if (input.businessCity !== undefined) user.businessCity = input.businessCity.trim();
    if (input.businessArea !== undefined) user.businessArea = input.businessArea.trim();
    if (input.businessStreet !== undefined) user.businessStreet = input.businessStreet.trim();
    user.updatedAt = new Date();
    await this.users.save(user);
    return this.ownerDetails(userId);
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

  private async issueOtp(phone: string, purpose: 'REGISTRATION' | 'PASSWORD_RESET', userId: string): Promise<OtpIssuanceResult> {
    const cooldown = purpose === 'REGISTRATION'
      ? this.config.getOrThrow<number>('OTP_RESEND_COOLDOWN_SECONDS')
      : this.config.getOrThrow<number>('PASSWORD_RESET_RESEND_COOLDOWN_SECONDS');
    const ttl = purpose === 'REGISTRATION'
      ? this.config.getOrThrow<number>('OTP_EXPIRATION_SECONDS')
      : this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS');
    const cooldownKey = `auth:otp:cooldown:${phone}:${purpose}`;
    const cooldownSet = await this.redis.set(cooldownKey, '1', 'EX', cooldown, 'NX');
    if (cooldownSet !== 'OK') return this.genericOtpResult(purpose);
    const otp = randomInt(100000, 1000000).toString();
    await this.dataSource.transaction(async (manager) => {
      const challenges = manager.getRepository(OtpChallengeEntity);
      await challenges.update(
        { phone, purpose, consumedAt: IsNull() },
        { consumedAt: new Date() },
      );
      await challenges.save(challenges.create({
        userId,
        phone,
        purpose,
        codeHash: this.hashSecret(otp),
        expiresAt: new Date(Date.now() + ttl * 1000),
        consumedAt: null,
        attemptCount: 0,
        createdAt: new Date(),
      }));
      await this.otpOutbox.enqueue(manager, userId, otp, purpose);
    });
    return this.genericOtpResult(purpose);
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
    if (!challenge) throw this.invalidOtp();
    if (challenge.expiresAt.getTime() <= Date.now()) throw this.invalidOtp();
    if (challenge.attemptCount >= maxAttempts) throw this.invalidOtp();
    if (challenge.codeHash !== this.hashSecret(otp)) {
      challenge.attemptCount += 1;
      await this.otp.save(challenge);
      if (challenge.attemptCount >= maxAttempts) {
        throw this.invalidOtp();
      }
      throw this.invalidOtp();
    }
    challenge.consumedAt = new Date();
    await this.otp.save(challenge);
    const user = challenge.userId
      ? await this.users.findOne({ where: { id: challenge.userId } })
      : await this.users.findOne({ where: { phone } });
    if (!user) throw this.invalidOtp();
    return user;
  }

  private async createSession(user: UserEntity, familyId?: string): Promise<AuthSession> {
    const roles = await this.roles
      .createQueryBuilder('role')
      .innerJoin(UserRoleEntity, 'ur', 'ur.role_id = role.id')
      .where('ur.user_id = :userId', { userId: user.id })
      .getMany();
    const roleNames = roles.map((role) => role.name);
    const employee = await this.employees.findOne({ where: { userId: user.id } });
    const payload = {
      sub: user.id,
      roles: roleNames,
      permissions: await this.loadPermissions(roleNames),
      employeeId: employee?.isActive ? employee.id : null,
    };
    const accessSeconds = this.config.getOrThrow<number>('ACCESS_TOKEN_EXPIRATION_SECONDS');
    const accessJti = randomUUID();
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: accessSeconds,
      jwtid: accessJti,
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
      accessJti,
      accessExpiresAt: new Date(Date.now() + accessSeconds * 1000),
      accessRevokedAt: null,
      createdAt: new Date(),
    }));
    await this.redis.set(this.accessTokenKey(accessJti), 'active', 'EX', accessSeconds);
    void stored;
    return { accessToken, refreshToken, expiresIn: accessSeconds, refreshExpiresIn: refreshSeconds };
  }

  private async assignRole(
    userId: string,
    roleName: 'CLIENT' | 'ADMIN' | 'SUPER_ADMIN' | 'EMPLOYEE',
  ): Promise<void> {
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

  private genericOtpResult(purpose: 'REGISTRATION' | 'PASSWORD_RESET'): OtpIssuanceResult {
    const registration = purpose === 'REGISTRATION';
    return {
      message: 'If this phone number is eligible, an OTP will be sent.',
      expiresIn: this.config.getOrThrow<number>(
        registration ? 'OTP_EXPIRATION_SECONDS' : 'PASSWORD_RESET_EXPIRATION_SECONDS',
      ),
      resendCooldownSeconds: this.config.getOrThrow<number>(
        registration ? 'OTP_RESEND_COOLDOWN_SECONDS' : 'PASSWORD_RESET_RESEND_COOLDOWN_SECONDS',
      ),
    };
  }

  private invalidOtp(): UnprocessableEntityException {
    return new UnprocessableEntityException({
      code: 'OTP_INVALID_OR_EXPIRED',
      message: 'The OTP is invalid or expired.',
    });
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid phone number or password',
    });
  }

  private isUniqueViolation(error: unknown): boolean {
    return typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505';
  }

  private async dummyPasswordHash(): Promise<string> {
    if (!AuthService.dummyHash) {
      AuthService.dummyHash = bcrypt.hash(randomBytes(32).toString('hex'), 12);
    }
    return AuthService.dummyHash;
  }

  private static dummyHash: Promise<string> | null = null;

  private accessTokenKey(jti: string): string {
    return `auth:access:${jti}`;
  }

  private async markAccessTokenRevoked(token: RefreshTokenEntity): Promise<void> {
    if (!token.accessJti || !token.accessExpiresAt || token.accessExpiresAt.getTime() <= Date.now()) {
      return;
    }
    await this.setAccessTokenState(
      token.accessJti,
      'revoked',
      Math.floor(token.accessExpiresAt.getTime() / 1000),
    );
  }

  private async setAccessTokenState(
    jti: string,
    state: 'active' | 'revoked',
    expiresAt: number,
  ): Promise<void> {
    const ttl = expiresAt - Math.floor(Date.now() / 1000);
    if (ttl <= 0) return;
    try {
      await this.redis.set(this.accessTokenKey(jti), state, 'EX', ttl);
    } catch {
      throw new ServiceUnavailableException('AUTHENTICATION_TEMPORARILY_UNAVAILABLE');
    }
  }
}
