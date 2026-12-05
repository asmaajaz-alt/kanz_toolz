/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  ConflictException,
  HttpException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { QueryFailedError } from 'typeorm';
import { otpDigest } from './otp-digest';
import { ratePolicies } from './auth-rate-limit';
import { AuthService } from './services/auth.service';

function repo(initial: Record<string, unknown> = {}): any {
  return {
    findOne: jest.fn().mockResolvedValue(initial.findOne ?? null),
    findOneBy: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn(async (value: unknown) => value),
    create: jest.fn((value: unknown) => value),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    insert: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn().mockResolvedValue(undefined),
    createQueryBuilder: jest.fn(() => ({
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
      innerJoin: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    })),
  };
}

describe('AuthService', () => {
  const configValues: Record<string, unknown> = {
    ...ratePolicies,
    OTP_HMAC_SECRET: 'ab'.repeat(32),
    OTP_EXPIRATION_SECONDS: 300,
    OTP_RESEND_COOLDOWN_SECONDS: 60,
    OTP_MAX_ATTEMPTS: 5,
    PASSWORD_RESET_EXPIRATION_SECONDS: 300,
    PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: 60,
    PASSWORD_RESET_MAX_ATTEMPTS: 5,
    ACCESS_TOKEN_EXPIRATION_SECONDS: 900,
    REFRESH_TOKEN_EXPIRATION_SECONDS: 604800,
    JWT_ACCESS_SECRET: 'test-access-secret-that-is-at-least-32-chars',
  };

  const redis = { eval: jest.fn().mockResolvedValue(1) };

  const jwt: any = {
    signAsync: jest.fn().mockResolvedValue('signed-access-token'),
  };

  function createService(overrides: Record<string, any> = {}) {
    const users = overrides.users ?? repo();
    const roles = overrides.roles ?? repo();
    roles.findOne = jest.fn().mockResolvedValue({ id: 'role-client', name: 'CLIENT' });
    roles.createQueryBuilder = jest.fn(() => ({
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 'role-client', name: 'CLIENT' }]),
    }));
    const userRoles = overrides.userRoles ?? repo();
    const otp = overrides.otp ?? repo();
    const grants = overrides.grants ?? repo();
    const manager = {
      withRepository: (repository: unknown) => repository,
      getRepository: () => grants,
      transaction: (first: string | ((manager: unknown) => unknown), run?: (manager: unknown) => unknown) =>
        (typeof first === 'function' ? first : run!)(manager),
    };
    users.manager = manager;
    const refresh = overrides.refresh ?? repo();
    const employees = overrides.employees ?? repo();
    const permissions = overrides.permissions ?? repo();
    const rolePermissions = overrides.rolePermissions ?? repo();
    const addresses = overrides.addresses ?? repo();
    const config = {
      getOrThrow: jest.fn((key: string) => configValues[key]),
    };
    const whatsappOtpSender = overrides.whatsappOtpSender ?? {
      sendOtp: jest.fn().mockResolvedValue(undefined),
    };

    return new AuthService(
      users,
      roles,
      userRoles,
      permissions,
      rolePermissions,
      otp,
      refresh,
      employees,
      addresses,
      jwt,
      config as any,
      redis as never,
      whatsappOtpSender,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    redis.eval.mockResolvedValue(1);
  });

  it('rejects duplicate phone registration', async () => {
    const users = repo();
    users.save.mockRejectedValue(new QueryFailedError('insert', [], Object.assign(new Error(), { code: '23505' })));
    const service = createService({ users });
    await expect(service.register({
      fullName: 'Test User',
      phone: '+963912345678',
      password: 'LongPassword!123',
      passwordConfirmation: 'LongPassword!123',
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects an expired OTP', async () => {
    const otp = repo();
    otp.findOne.mockResolvedValue({
      id: 'challenge',
      userId: 'user-1',
      phone: '+963912345678',
      purpose: 'REGISTRATION',
      codeHash: createHash('sha256').update('123456').digest('hex'),
      expiresAt: new Date(Date.now() - 1000),
      consumedAt: null,
      attemptCount: 0,
    });
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678',
      status: 'ACTIVE',
      passwordHash: 'hash',
    });
    const service = createService({ otp, users });
    await expect(service.verifyRegistrationOtp('+963912345678', '123456'))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('blocks OTP verification after five incorrect attempts', async () => {
    const otp = repo();
    otp.findOne.mockResolvedValue({
      id: 'challenge',
      userId: 'user-1',
      phone: '+963912345678',
      purpose: 'REGISTRATION',
      codeHash: createHash('sha256').update('123456').digest('hex'),
      expiresAt: new Date(Date.now() + 300000),
      consumedAt: null,
      attemptCount: 4,
    });
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', phone: '+963912345678', status: 'ACTIVE' });
    const service = createService({ otp, users });
    await expect(service.verifyRegistrationOtp('+963912345678', '999999'))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('rejects login rate-limit abuse', async () => {
    redis.eval.mockResolvedValue(11);
    const service = createService();
    await expect(service.login('+963912345678', 'wrong-password'))
      .rejects.toBeInstanceOf(HttpException);
  });

  it('requires Client verification before issuing a session even with the correct password', async () => {
    const phone = '+963912345678';
    const password = 'LongPassword!123';
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'unverified-client', phone, passwordHash: await AuthService.hashPassword(password),
      phoneVerifiedAt: null, status: 'ACTIVE',
    });
    await expect(createService({ users }).login(phone, password))
      .rejects.toMatchObject({ response: { code: 'PHONE_NOT_VERIFIED' } });
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('rejects reused refresh tokens and revokes the family', async () => {
    const refresh = repo();
    refresh.findOne.mockResolvedValue({
      id: 'old-token',
      userId: 'user-1',
      familyId: 'family-1',
      tokenHash: createHash('sha256').update('raw-old-token').digest('hex'),
      expiresAt: new Date(Date.now() + 60000),
      revokedAt: new Date(),
    });
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', status: 'ACTIVE' });
    const service = createService({ refresh, users });
    await expect(service.refresh('raw-old-token'))
      .rejects.toMatchObject({ response: { code: 'REFRESH_TOKEN_REUSE' } });
    expect(refresh.update).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', familyId: 'family-1' }),
      expect.objectContaining({ revokedAt: expect.any(Date) }),
    );
  });

  it('sends registration OTP through WhatsApp without returning it', async () => {
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678', status: 'ACTIVE',
    });
    const whatsappOtpSender = { sendOtp: jest.fn().mockResolvedValue(undefined) };
    const service = createService({ otp, users, whatsappOtpSender });
    const result = await service.resendOtp('+963912345678', 'REGISTER');
    expect(result.resendAvailableIn).toBe(60);
    expect(result).not.toHaveProperty('devOtp');
    expect(whatsappOtpSender.sendOtp).toHaveBeenCalledWith(
      '+963912345678',
      expect.stringMatching(/^\d{6}$/),
      'REGISTRATION',
    );
  });

  it('sends password-reset OTP through WhatsApp', async () => {
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678', status: 'ACTIVE',
    });
    const whatsappOtpSender = { sendOtp: jest.fn().mockResolvedValue(undefined) };
    const service = createService({ otp, users, whatsappOtpSender });
    const result = await service.resendOtp('+963912345678', 'PASSWORD_RESET');
    expect(result.resendAvailableIn).toBe(60);
    expect(result).not.toHaveProperty('devOtp');
    expect(whatsappOtpSender.sendOtp).toHaveBeenCalledWith(
      '+963912345678',
      expect.stringMatching(/^\d{6}$/),
      'PASSWORD_RESET',
    );
  });

  it('propagates a delivery failure and never reports success', async () => {
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', phone: '+963912345678', status: 'ACTIVE' });
    const whatsappOtpSender = {
      sendOtp: jest.fn().mockRejectedValue(new Error('provider unavailable')),
    };
    const service = createService({ otp, users, whatsappOtpSender });

    await expect(service.resendOtp('+963912345678', 'REGISTER')).rejects.toThrow();
    expect(whatsappOtpSender.sendOtp).toHaveBeenCalledTimes(1);
  });

  it('enforces resend cooldown', async () => {
    const otp = repo();
    otp.findOneBy.mockResolvedValue({ createdAt: new Date(Date.now() - 18_000), expiresAt: new Date(Date.now() + 300_000) });
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', phone: '+963912345678', status: 'ACTIVE' });
    const service = createService({ users, otp });
    await expect(service.resendOtp('+963912345678', 'REGISTER'))
      .resolves.toMatchObject({ resendAvailableIn: 42 });
  });

  it('rejects invalid refresh tokens', async () => {
    const refresh = repo();
    refresh.findOne.mockResolvedValue(null);
    const service = createService({ refresh });
    await expect(service.refresh('unknown-token'))
      .rejects.toMatchObject({ response: { code: 'REFRESH_TOKEN_INVALID' } });
  });

  it('rejects expired refresh tokens', async () => {
    const refresh = repo();
    refresh.findOne.mockResolvedValue({
      id: 'expired-token',
      userId: 'user-1',
      familyId: 'family-1',
      tokenHash: createHash('sha256').update('raw-token').digest('hex'),
      expiresAt: new Date(Date.now() - 1000),
      revokedAt: null,
    });
    const users = repo({ findOne: { id: 'user-1' } });
    const service = createService({ refresh, users });
    await expect(service.refresh('raw-token'))
      .rejects.toMatchObject({ response: { code: 'REFRESH_TOKEN_EXPIRED' } });
  });

  it('logs out and revokes the active refresh token', async () => {
    const refresh = repo();
    refresh.findOneBy.mockResolvedValue({
      id: 'active-token',
      userId: 'user-1',
      familyId: 'family-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const users = repo({ findOne: { id: 'user-1' } });
    const service = createService({ refresh, users });
    await expect(service.logout('user-1', 'raw-token')).resolves.toEqual({ loggedOut: true });
    expect(refresh.findOneBy).toHaveBeenCalledWith({
      userId: 'user-1', tokenHash: createHash('sha256').update('raw-token').digest('hex'),
    });
    expect(refresh.update).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1', familyId: 'family-1' }), expect.objectContaining({
      revokedAt: expect.any(Date),
    }));
  });

  it('hashes the sent OTP and allows normal verification', async () => {
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678',
      status: 'ACTIVE',
      passwordHash: 'hash',
    });
    const whatsappOtpSender = { sendOtp: jest.fn().mockResolvedValue(undefined) };
    const service = createService({ otp, users, whatsappOtpSender });
    await service.resendOtp('+963912345678', 'REGISTER');
    const sentOtp = whatsappOtpSender.sendOtp.mock.calls[0][1] as string;
    expect(sentOtp).toMatch(/^\d{6}$/);
    const storedChallenge = otp.insert.mock.calls[0][0];
    expect(storedChallenge.codeHash).not.toBe(sentOtp);
    expect(storedChallenge.codeHash).toBe(otpDigest('ab'.repeat(32), 'user-1', '+963912345678', 'REGISTRATION', sentOtp));

    otp.findOne.mockResolvedValue({
      ...storedChallenge,
      expiresAt: new Date(Date.now() + 300000),
      consumedAt: null,
      attemptCount: 0,
    });
    await expect(service.verifyRegistrationOtp('+963912345678', sentOtp))
      .resolves.toBeDefined();
  });

  it('rotates refresh tokens successfully', async () => {
    const oldHash = createHash('sha256').update('old-refresh').digest('hex');
    const refresh = repo();
    refresh.findOne.mockResolvedValue({
        id: 'old-token',
        userId: 'user-1',
        familyId: 'family-1',
        tokenHash: oldHash,
        expiresAt: new Date(Date.now() + 60000),
        revokedAt: null,
    });
    refresh.save.mockImplementation(async (value: object) => ({ ...value, id: 'new-token' }));
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', status: 'ACTIVE', phone: '+963912345678' });
    const service = createService({ refresh, users });
    await expect(service.refresh('old-refresh')).resolves.toMatchObject({
      accessToken: 'signed-access-token',
      refreshToken: expect.any(String),
    });
    expect(refresh.update).toHaveBeenCalledWith('old-token', expect.objectContaining({
      replacedBy: 'new-token',
    }));
  });

  it('password reset advances the access-token version and revokes existing refresh sessions', async () => {
    const resetToken = 'r'.repeat(64);
    const grants = repo();
    grants.findOneBy.mockResolvedValue({
      id: 'reset-challenge',
      userId: 'user-1',
      tokenHash: createHash('sha256').update(resetToken).digest('hex'),
      expiresAt: new Date(Date.now() + 300000),
      consumedAt: null,
    });
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      passwordHash: 'old-hash',
      authVersion: 4,
    });
    const refresh = repo();
    const service = createService({ grants, users, refresh });
    await expect(service.resetPassword(
      resetToken,
      'NewLongPassword!123',
      'NewLongPassword!123',
    )).resolves.toMatchObject({ revokedSessions: 1 });
    expect(users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({ authVersion: 5 }));
    expect(refresh.update).toHaveBeenCalledWith(
      { userId: 'user-1', revokedAt: expect.anything() },
      { revokedAt: expect.any(Date) },
    );
  });

  it('sends a registration OTP for an unverified active account', async () => {
    const users = repo({
      findOne: { id: 'user-1', phone: '+963912345678', status: 'ACTIVE', phoneVerifiedAt: null },
    });
    const sendOtp = jest.fn().mockResolvedValue(undefined);
    const service = createService({ users, whatsappOtpSender: { sendOtp } });
    await expect(service.sendAccountVerificationOtp('user-1')).resolves.toMatchObject({
      message: 'OTP sent successfully',
    });
    expect(sendOtp).toHaveBeenCalledWith('+963912345678', expect.any(String), 'REGISTRATION');
  });

  it('refuses account verification after the phone is already verified', async () => {
    const users = repo({
      findOne: { id: 'user-1', phone: '+963912345678', status: 'ACTIVE', phoneVerifiedAt: new Date() },
    });
    const service = createService({ users });
    await expect(service.sendAccountVerificationOtp('user-1'))
      .rejects.toThrow('ACCOUNT_NOT_ELIGIBLE_FOR_VERIFICATION');
  });

  it('revokes refresh tokens and advances the access-token version', async () => {
    const users = repo({ findOne: { id: 'user-1', authVersion: 2 } });
    const refresh = repo();
    refresh.update.mockResolvedValue({ affected: 2 });
    const service = createService({ users, refresh });
    await expect(service.revokeUserSessions('user-1')).resolves.toBe(2);
    expect(users.update).toHaveBeenCalledWith('user-1', expect.objectContaining({ authVersion: 3 }));
    expect(refresh.update).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
      expect.objectContaining({ revokedAt: expect.any(Date) }),
    );
  });
});
