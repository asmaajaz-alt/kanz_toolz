import {
  ConflictException,
  ForbiddenException,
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
import { randomBytes, randomInt, createHash, randomUUID, timingSafeEqual } from 'crypto';
import Redis from 'ioredis';
import { EntityManager, IsNull, QueryFailedError, Repository } from 'typeorm';
import { REDIS_CLIENT } from '../../../redis/redis.constants';
import {
  OtpChallengeEntity,
  PasswordResetGrantEntity,
  PermissionEntity,
  RefreshTokenEntity,
  RoleEntity,
  RolePermissionEntity,
  UserRoleEntity,
} from '../entities/auth.entities';
import { AddressEntity, UserEntity } from '../../users/entities/users.entities';
import { EmployeeEntity } from '../../employees/entities/employee.entity';
import { ACCESS_TOKEN_ALGORITHM, AccessTokenPayload, AccountRole } from '../interfaces';
import { AddressInput, UpdateAddressRequest } from '../dto/account.dto';
import { enforceRateLimit, parseRatePolicy, RatePolicy } from '../auth-rate-limit';
import { otpDigest } from '../otp-digest';
import { WhatsAppOtpSender } from './whatsapp-otp.sender';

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
}

@Injectable()
export class AuthService {
  static hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }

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
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly whatsappOtpSender: WhatsAppOtpSender,
  ) {}

  async register(input: { fullName: string; phone: string; password: string; passwordConfirmation: string }, source = 'internal'): Promise<OtpIssuanceResult> {
    if (input.password !== input.passwordConfirmation) {
      throw new UnprocessableEntityException({ code: 'PASSWORD_MISMATCH', message: 'Password confirmation does not match' });
    }
    await this.limit('AUTH_RATE_OTP_ISSUE', source, input.phone, 'REGISTRATION');
    const passwordHash = await AuthService.hashPassword(input.password);
    let user: UserEntity;
    try {
      user = await this.users.manager.transaction(async (manager) => {
        const users = manager.withRepository(this.users);
        const now = new Date();
        const created = await users.save(users.create({
          fullName: input.fullName, phone: input.phone, passwordHash,
          status: 'ACTIVE', phoneVerifiedAt: null, createdAt: now, updatedAt: now,
        }));
        await this.assignRole(created.id, 'CLIENT', manager);
        return created;
      });
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23505') {
        throw new ConflictException({ code: 'PHONE_ALREADY_REGISTERED', message: 'Phone number is already registered' });
      }
      throw error;
    }
    // WhatsApp delivery starts only after the account and role have committed.
    return this.issueOtp(input.phone, 'REGISTRATION', user.id);
  }

  async verifyRegistrationOtp(phone: string, otp: string, source = 'internal'): Promise<AuthSession> {
    return this.verifyOtp(phone, 'REGISTRATION', otp, source, async (manager, user) => {
      const now = new Date();
      await manager.withRepository(this.users).update(user.id, {
        phoneVerifiedAt: now,
        updatedAt: now,
      });
      const { session } = await this.createSession(manager, user);
      return session;
    });
  }

  async resendOtp(phone: string, purpose: 'REGISTER' | 'PASSWORD_RESET', source = 'internal'): Promise<OtpIssuanceResult> {
    if (purpose === 'PASSWORD_RESET') return this.forgotPassword(phone, source);
    await this.limit('AUTH_RATE_OTP_ISSUE', source, phone, 'REGISTRATION');
    const user = await this.users.findOne({ where: { phone } });
    if (!user || user.status !== 'ACTIVE') {
      return {
        message: 'If this phone number is eligible, an OTP will be sent.',
        expiresIn: this.config.getOrThrow<number>('OTP_EXPIRATION_SECONDS'),
        resendAvailableIn: 0,
      };
    }
    return this.issueOtp(phone, 'REGISTRATION', user.id);
  }

  async login(phone: string, password: string, source = 'internal'): Promise<AuthSession> {
    await this.limit('AUTH_RATE_LOGIN', source, phone);
    const user = await this.users.findOne({ where: { phone } });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid phone number or password' });
    }
    return this.users.manager.transaction('READ COMMITTED', async (manager) => {
      const current = await this.lockUser(manager, { id: user.id });
      // Password verification runs before locking. Recheck the credential snapshot
      // so a login verified against the previous password cannot issue a session.
      if (!current || current.phone !== phone || current.passwordHash !== user.passwordHash) {
        throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid phone number or password' });
      }
      if (!current.phoneVerifiedAt) throw new ForbiddenException({ code: 'PHONE_NOT_VERIFIED', message: 'Phone number is not verified' });
      if (current.status !== 'ACTIVE') throw new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
      const { session } = await this.createSession(manager, current);
      return session;
    });
  }

  async forgotPassword(phone: string, source = 'internal'): Promise<OtpIssuanceResult> {
    await this.limit('AUTH_RATE_OTP_ISSUE', source, phone, 'PASSWORD_RESET');
    const user = await this.users.findOne({ where: { phone } });
    if (user?.status === 'ACTIVE') {
      try {
        await this.issueOtp(phone, 'PASSWORD_RESET', user.id);
      } catch (error) {
        if (!(error instanceof ServiceUnavailableException)) throw error;
      }
    }
    return {
      message: 'If this phone number is eligible, an OTP will be sent.',
      expiresIn: this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS'),
      resendAvailableIn: this.config.getOrThrow<number>('PASSWORD_RESET_RESEND_COOLDOWN_SECONDS'),
    };
  }

  async verifyPasswordResetOtp(phone: string, otp: string, source = 'internal'): Promise<{ resetToken: string; expiresIn: number }> {
    return this.verifyOtp(phone, 'PASSWORD_RESET', otp, source, async (manager, user) => {
      const resetToken = randomBytes(48).toString('base64url');
      const expiresIn = this.config.getOrThrow<number>('PASSWORD_RESET_EXPIRATION_SECONDS');
      const now = new Date();
      await manager.getRepository(PasswordResetGrantEntity).insert({
        userId: user.id,
        tokenHash: this.hashSecret(resetToken),
        createdAt: now,
        expiresAt: new Date(now.getTime() + expiresIn * 1000),
      });
      return { resetToken, expiresIn };
    });
  }

  async resetPassword(resetToken: string, password: string, confirmation: string, source = 'internal'): Promise<{ revokedSessions: number }> {
    await this.limit('AUTH_RATE_PASSWORD_RESET', source);
    if (password !== confirmation) {
      throw new UnprocessableEntityException({ code: 'PASSWORD_MISMATCH', message: 'Password confirmation does not match' });
    }
    const invalidGrant = new UnprocessableEntityException({
      code: 'RESET_TOKEN_INVALID',
      message: 'Reset token is invalid or expired',
    });
    if (!/^[A-Za-z0-9_-]{64}$/.test(resetToken)) throw invalidGrant;
    const tokenHash = this.hashSecret(resetToken);
    const candidate = await this.users.manager.getRepository(PasswordResetGrantEntity)
      .findOneBy({ tokenHash, consumedAt: IsNull() });
    if (!candidate || candidate.expiresAt.getTime() <= Date.now()) throw invalidGrant;
    const passwordHash = await AuthService.hashPassword(password);

    return this.users.manager.transaction('READ COMMITTED', async (manager) => {
      const user = await this.lockUser(manager, { id: candidate.userId });
      if (!user) throw invalidGrant;
      const grants = manager.getRepository(PasswordResetGrantEntity);
      const grant = await grants.findOneBy({ id: candidate.id, userId: user.id, consumedAt: IsNull() });
      const now = new Date();
      if (!grant || grant.expiresAt <= now) throw invalidGrant;

      await grants.update({ userId: user.id, consumedAt: IsNull() }, { consumedAt: now });
      await manager.withRepository(this.users).update(user.id, {
        passwordHash,
        authVersion: user.authVersion + 1,
        updatedAt: now,
      });
      const result = await manager.withRepository(this.refreshTokens)
        .update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: now });
      return { revokedSessions: result.affected ?? 0 };
    });
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    const tokenHash = this.hashSecret(refreshToken);
    const invalidToken = new UnauthorizedException({
      code: 'REFRESH_TOKEN_INVALID', message: 'Refresh token is invalid or expired',
    });
    const candidate = await this.refreshTokens.findOne({ where: { tokenHash } });
    if (!candidate) throw invalidToken;

    const session = await this.users.manager.transaction('READ COMMITTED', async (manager) => {
      const user = await this.lockUser(manager, { id: candidate.userId });
      if (!user) throw invalidToken;
      const tokens = manager.withRepository(this.refreshTokens);
      const stored = await tokens.findOne({ where: { tokenHash, userId: user.id } });
      if (!stored) throw invalidToken;
      const now = new Date();
      if (stored.expiresAt <= now) throw new UnauthorizedException({ code: 'REFRESH_TOKEN_EXPIRED', message: 'Refresh token has expired' });
      if (stored.revokedAt) {
        await tokens.update(
          { userId: user.id, familyId: stored.familyId, revokedAt: IsNull() },
          { revokedAt: now },
        );
        // Commit family revocation before reporting reuse to the caller.
        return null;
      }

      if (user.status !== 'ACTIVE') throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'Account is disabled' });
      const replacement = await this.createSession(manager, user, stored.familyId);
      await tokens.update(stored.id, { revokedAt: now, replacedBy: replacement.refreshId });
      return replacement.session;
    });
    if (!session) throw new UnauthorizedException({ code: 'REFRESH_TOKEN_REUSE', message: 'Refresh-token reuse detected' });
    return session;
  }

  async logout(userId: string, refreshToken?: string): Promise<{ loggedOut: boolean }> {
    if (refreshToken) {
      await this.users.manager.transaction('READ COMMITTED', async (manager) => {
        const user = await this.lockUser(manager, { id: userId });
        if (!user) return;
        const tokens = manager.withRepository(this.refreshTokens);
        const stored = await tokens.findOneBy({ userId, tokenHash: this.hashSecret(refreshToken) });
        const now = new Date();
        if (!stored || stored.expiresAt <= now || (stored.revokedAt && !stored.replacedBy)) return;
        await tokens.update(
          { userId, familyId: stored.familyId, revokedAt: IsNull() },
          { revokedAt: now },
        );
      });
    }
    return { loggedOut: true };
  }

  async sendAccountVerificationOtp(userId: string): Promise<OtpIssuanceResult> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE' || user.phoneVerifiedAt) {
      throw new UnauthorizedException('ACCOUNT_NOT_ELIGIBLE_FOR_VERIFICATION');
    }
    await this.limit('AUTH_RATE_OTP_ISSUE', `account-verification:${user.id}`, user.phone, 'REGISTRATION');
    return this.issueOtp(user.phone, 'REGISTRATION', user.id);
  }

  async revokeUserSessions(userId: string): Promise<number> {
    return this.users.manager.transaction('READ COMMITTED', async (manager) => {
      const user = await this.lockUser(manager, { id: userId });
      if (!user) return 0;
      const now = new Date();
      await manager.withRepository(this.users).update(user.id, {
        authVersion: user.authVersion + 1,
        updatedAt: now,
      });
      const result = await manager.withRepository(this.refreshTokens)
        .update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: now });
      return result.affected ?? 0;
    });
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
      provider: user.businessName ? { userId: user.id } : null,
    };
  }

  async updateProfile(userId: string, fullName?: string): Promise<Record<string, unknown>> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('UNAUTHENTICATED');
    await this.users.update(userId, { fullName: fullName || undefined, updatedAt: new Date() });
    return this.me(userId);
  }

  async listAddresses(userId: string): Promise<AddressEntity[]> {
    return this.addresses.find({ where: { userId } });
  }

  async createAddress(userId: string, input: AddressInput): Promise<AddressEntity> {
    return this.users.manager.transaction(async (manager) => {
      if (!await this.lockUser(manager, { id: userId })) throw new ForbiddenException('FORBIDDEN');
      const addresses = manager.withRepository(this.addresses);
      if (input.isDefault) await addresses.update({ userId, isDefault: true }, { isDefault: false });
      return addresses.save(addresses.create({
        userId, addressType: input.addressType ?? 'OTHER', label: input.label ?? null,
        city: input.city, area: input.area, street: input.street ?? null,
        isDefault: input.isDefault ?? false, createdAt: new Date(),
      }));
    });
  }

  async updateAddress(userId: string, addressId: string, input: UpdateAddressRequest): Promise<AddressEntity> {
    return this.users.manager.transaction(async (manager) => {
      if (!await this.lockUser(manager, { id: userId })) throw new ForbiddenException('FORBIDDEN');
      const addresses = manager.withRepository(this.addresses);
      const address = await addresses.findOneBy({ id: addressId, userId });
      if (!address) throw new ForbiddenException('FORBIDDEN');
      if (input.isDefault && !address.isDefault) {
        await addresses.update({ userId, isDefault: true }, { isDefault: false });
      }
      address.addressType = input.addressType ?? address.addressType;
      address.city = input.city ?? address.city;
      address.area = input.area ?? address.area;
      address.isDefault = input.isDefault ?? address.isDefault;
      if (input.label !== undefined) address.label = input.label;
      if (input.street !== undefined) address.street = input.street;
      return addresses.save(address);
    });
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    await this.users.manager.transaction(async (manager) => {
      if (!await this.lockUser(manager, { id: userId })) throw new ForbiddenException('FORBIDDEN');
      const result = await manager.withRepository(this.addresses).delete({ id: addressId, userId });
      if (!result.affected) throw new ForbiddenException('FORBIDDEN');
    });
  }

  private async issueOtp(phone: string, purpose: 'REGISTRATION' | 'PASSWORD_RESET', userId: string): Promise<OtpIssuanceResult> {
    const cooldown = this.config.getOrThrow<number>(
      purpose === 'REGISTRATION' ? 'OTP_RESEND_COOLDOWN_SECONDS' : 'PASSWORD_RESET_RESEND_COOLDOWN_SECONDS',
    );
    const ttl = this.config.getOrThrow<number>(
      purpose === 'REGISTRATION' ? 'OTP_EXPIRATION_SECONDS' : 'PASSWORD_RESET_EXPIRATION_SECONDS',
    );
    return this.users.manager.transaction('READ COMMITTED', async (manager) => {
      const user = await this.lockUser(manager, { id: userId });
      if (!user || user.phone !== phone || user.status !== 'ACTIVE') {
        throw new ServiceUnavailableException('OTP_DELIVERY_FAILED');
      }
      const challenges = manager.withRepository(this.otp);
      const now = new Date();
      const current = await challenges.findOneBy({ userId, purpose, consumedAt: IsNull() });
      if (current && current.expiresAt > now) {
        const remaining = Math.ceil((current.createdAt.getTime() + cooldown * 1000 - now.getTime()) / 1000);
        if (remaining > 0) {
          return { message: 'OTP resend cooldown active', expiresIn: ttl, resendAvailableIn: remaining };
        }
      }
      const otp = randomInt(100000, 1000000).toString();
      if (current) await challenges.update(current.id, { consumedAt: now });
      await challenges.insert({
        userId, phone, purpose,
        codeHash: this.hashOtp(userId, phone, purpose, otp),
        expiresAt: new Date(now.getTime() + ttl * 1000),
        attemptCount: 0, createdAt: now,
      });
      // Hold the user lock through the bounded provider call. A competing
      // verifier or resend cannot invalidate the code before submission.
      await this.whatsappOtpSender.sendOtp(phone, otp, purpose);
      return { message: 'OTP sent successfully', expiresIn: ttl, resendAvailableIn: cooldown };
    });
  }

  // Every credential mutation locks the user first. Unlocked digest lookups
  // locate the user only; credential state is read again under the user lock.
  private lockUser(manager: EntityManager, where: { id: string } | { phone: string }): Promise<UserEntity | null> {
    return manager.withRepository(this.users).findOne({
      where,
      lock: { mode: 'pessimistic_write' },
    });
  }

  private async verifyOtp<T>(
    phone: string,
    purpose: 'REGISTRATION' | 'PASSWORD_RESET',
    otp: string,
    source: string,
    onVerified: (manager: EntityManager, user: UserEntity) => Promise<T>,
  ): Promise<T> {
    await this.limit('AUTH_RATE_OTP_VERIFY', source, phone, purpose);
    const maxAttempts = this.config.getOrThrow<number>(
      purpose === 'REGISTRATION' ? 'OTP_MAX_ATTEMPTS' : 'PASSWORD_RESET_MAX_ATTEMPTS',
    );
    const invalid = { code: 'OTP_INVALID', message: 'The OTP is invalid' };
    const exhausted = { code: 'OTP_ATTEMPTS_EXCEEDED', message: 'Too many OTP attempts' };

    const result = await this.users.manager.transaction('READ COMMITTED', async (manager) => {
      const user = await this.lockUser(manager, { phone });
      if (!user || user.status !== 'ACTIVE') return { error: invalid };
      const challenges = manager.withRepository(this.otp);
      const challenge = await challenges.findOne({
        where: { userId: user.id, phone, purpose, consumedAt: IsNull() },
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      if (!challenge) return { error: invalid };
      const now = new Date();
      if (challenge.expiresAt <= now) return { error: { code: 'OTP_EXPIRED', message: 'The OTP has expired' } };
      if (challenge.attemptCount >= maxAttempts) return { error: exhausted };
      const expected = Buffer.from(challenge.codeHash, 'hex');
      const actual = Buffer.from(this.hashOtp(user.id, phone, purpose, otp), 'hex');
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        const attemptCount = challenge.attemptCount + 1;
        await challenges.update(challenge.id, { attemptCount });
        return { error: attemptCount === maxAttempts ? exhausted : invalid };
      }
      await challenges.update(challenge.id, { consumedAt: now });
      return { value: await onVerified(manager, user) };
    });
    if (result.error) throw new UnprocessableEntityException(result.error);
    return result.value;
  }

  private async createSession(
    manager: EntityManager,
    user: UserEntity,
    familyId: string = randomUUID(),
  ): Promise<{ session: AuthSession; refreshId: string }> {
    const roles = await manager.withRepository(this.roles)
      .createQueryBuilder('role')
      .innerJoin(UserRoleEntity, 'ur', 'ur.role_id = role.id')
      .where('ur.user_id = :userId', { userId: user.id })
      .getMany();
    const roleNames = roles.map((role) => role.name);
    if (!roleNames.includes('CLIENT')) {
      await this.assignRole(user.id, 'CLIENT', manager);
      roleNames.push('CLIENT');
    }
    const employee = await manager.withRepository(this.employees).findOne({ where: { userId: user.id } });
    const payload: AccessTokenPayload = {
      sub: user.id,
      roles: roleNames,
      permissions: await this.loadPermissions(manager, roleNames),
      employeeId: employee?.isActive ? employee.id : null,
    };
    const accessSeconds = this.config.getOrThrow<number>('ACCESS_TOKEN_EXPIRATION_SECONDS');
    const accessToken = await this.jwt.signAsync({ ...payload, authVersion: user.authVersion }, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      algorithm: ACCESS_TOKEN_ALGORITHM,
      expiresIn: accessSeconds,
    });
    const refreshSeconds = this.config.getOrThrow<number>('REFRESH_TOKEN_EXPIRATION_SECONDS');
    const refreshToken = randomBytes(48).toString('base64url');
    const tokens = manager.withRepository(this.refreshTokens);
    const stored = await tokens.save(tokens.create({
      userId: user.id,
      tokenHash: this.hashSecret(refreshToken),
      familyId,
      expiresAt: new Date(Date.now() + refreshSeconds * 1000),
      revokedAt: null,
      replacedBy: null,
      createdAt: new Date(),
    }));
    return {
      refreshId: stored.id,
      session: { accessToken, refreshToken, expiresIn: accessSeconds, refreshExpiresIn: refreshSeconds },
    };
  }

  private async assignRole(userId: string, roleName: AccountRole, manager = this.users.manager): Promise<void> {
    const role = await manager.withRepository(this.roles).findOne({ where: { name: roleName } });
    if (!role) throw new ServiceUnavailableException('ROLE_CONFIGURATION_MISSING');
    const userRoles = manager.withRepository(this.userRoles);
    await userRoles.save(userRoles.create({ userId, roleId: role.id }));
  }

  private async loadPermissions(manager: EntityManager, roleNames: string[]): Promise<string[]> {
    if (!roleNames.length) return [];
    const permissions = await manager.withRepository(this.permissions)
      .createQueryBuilder('permission')
      .innerJoin(RolePermissionEntity, 'rp', 'rp.permission_id = permission.id')
      .innerJoin(RoleEntity, 'role', 'role.id = rp.role_id')
      .where('role.name IN (:...roleNames)', { roleNames })
      .getMany();
    return [...new Set(permissions.map((permission) => permission.name))];
  }

  private async limit(policy: RatePolicy, source: string, phone?: string, purpose = 'any'): Promise<void> {
    const [phoneLimit, sourceLimit, window] = parseRatePolicy(this.config.getOrThrow<string>(policy));
    await enforceRateLimit(this.redis, `auth:limit:${policy}:${purpose}:source:${this.hashSecret(source)}`, sourceLimit, window);
    if (phone) {
      await enforceRateLimit(this.redis, `auth:limit:${policy}:${purpose}:phone:${this.hashSecret(phone.trim())}`, phoneLimit, window);
    }
  }

  private hashOtp(userId: string, phone: string, purpose: string, otp: string): string {
    return otpDigest(this.config.getOrThrow<string>('OTP_HMAC_SECRET'), userId, phone, purpose, otp);
  }

  private hashSecret(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
