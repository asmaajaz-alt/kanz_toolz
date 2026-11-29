/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  ConflictException,
  HttpException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';

function repo(initial: Record<string, unknown> = {}): any {
  return {
    findOne: jest.fn().mockResolvedValue(initial.findOne ?? null),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn(async (value: unknown) => value),
    create: jest.fn((value: unknown) => value),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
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
    NODE_ENV: 'development',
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

  const redis: any = {
    ttl: jest.fn().mockResolvedValue(-1),
    set: jest.fn().mockResolvedValue('OK'),
    incr: jest.fn().mockResolvedValue(1),
    expire: jest.fn().mockResolvedValue(1),
  };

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
    const refresh = overrides.refresh ?? repo();
    const providers = overrides.providers ?? repo();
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
      providers,
      employees,
      addresses,
      jwt,
      config as any,
      redis,
      whatsappOtpSender,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    redis.incr.mockResolvedValue(1);
    redis.ttl.mockResolvedValue(-1);
  });

  it('rejects duplicate phone registration', async () => {
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'existing-user' });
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
    users.findOne.mockResolvedValue({ id: 'user-1', phone: '+963912345678' });
    const service = createService({ otp, users });
    await expect(service.verifyRegistrationOtp('+963912345678', '999999'))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('rejects login rate-limit abuse', async () => {
    redis.incr.mockResolvedValue(11);
    const service = createService();
    await expect(service.login('+963912345678', 'wrong-password'))
      .rejects.toBeInstanceOf(HttpException);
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
  });

  it('sends registration OTP through WhatsApp without returning it', async () => {
    redis.ttl.mockResolvedValue(-1);
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678',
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
    redis.ttl.mockResolvedValue(-1);
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678',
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

  it('does not persist or report an OTP when WhatsApp delivery fails', async () => {
    redis.ttl.mockResolvedValue(-1);
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', phone: '+963912345678' });
    const whatsappOtpSender = {
      sendOtp: jest.fn().mockRejectedValue(new Error('provider unavailable')),
    };
    const service = createService({ otp, users, whatsappOtpSender });

    await expect(service.resendOtp('+963912345678', 'REGISTER')).rejects.toThrow();
    expect(otp.save).not.toHaveBeenCalled();
    expect(otp.update).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('enforces resend cooldown', async () => {
    redis.ttl.mockResolvedValue(42);
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', phone: '+963912345678' });
    const service = createService({ users });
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
    const service = createService({ refresh });
    await expect(service.refresh('raw-token'))
      .rejects.toMatchObject({ response: { code: 'REFRESH_TOKEN_EXPIRED' } });
  });

  it('logs out and revokes the active refresh token', async () => {
    const refresh = repo();
    refresh.findOne.mockResolvedValue({
      id: 'active-token',
      userId: 'user-1',
      familyId: 'family-1',
    });
    const service = createService({ refresh });
    await expect(service.logout('raw-token')).resolves.toEqual({ loggedOut: true });
    expect(refresh.update).toHaveBeenCalledWith('active-token', expect.objectContaining({
      revokedAt: expect.any(Date),
    }));
  });

  it('hashes the sent OTP and allows normal verification', async () => {
    redis.ttl.mockResolvedValue(-1);
    const otp = repo();
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678',
      status: 'ACTIVE',
      passwordHash: 'hash',
    });
    otp.save.mockImplementation(async (challenge: any) => challenge);
    const whatsappOtpSender = { sendOtp: jest.fn().mockResolvedValue(undefined) };
    const service = createService({ otp, users, whatsappOtpSender });
    await service.resendOtp('+963912345678', 'REGISTER');
    const sentOtp = whatsappOtpSender.sendOtp.mock.calls[0][1] as string;
    expect(sentOtp).toMatch(/^\d{6}$/);
    const storedChallenge = otp.save.mock.calls[0][0];
    expect(storedChallenge.codeHash).not.toBe(sentOtp);
    expect(storedChallenge.codeHash).toBe(createHash('sha256').update(sentOtp).digest('hex'));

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
    refresh.findOne
      .mockResolvedValueOnce({
        id: 'old-token',
        userId: 'user-1',
        familyId: 'family-1',
        tokenHash: oldHash,
        expiresAt: new Date(Date.now() + 60000),
        revokedAt: null,
      })
      .mockResolvedValueOnce({
        id: 'new-token',
        tokenHash: createHash('sha256').update('new-refresh').digest('hex'),
      });
    const users = repo();
    users.findOne.mockResolvedValue({ id: 'user-1', status: 'ACTIVE', phone: '+963912345678' });
    const service = createService({ refresh, users });
    await expect(service.refresh('old-refresh')).resolves.toMatchObject({
      accessToken: 'signed-access-token',
      refreshToken: expect.any(String),
    });
  });

  it('password reset revokes all existing refresh sessions', async () => {
    const resetToken = 'reset-token-at-least-32-characters-long';
    const otp = repo();
    otp.findOne.mockResolvedValue({
      id: 'reset-challenge',
      userId: 'user-1',
      phone: '+963912345678',
      purpose: 'PASSWORD_RESET',
      codeHash: createHash('sha256').update(resetToken).digest('hex'),
      expiresAt: new Date(Date.now() + 300000),
      consumedAt: null,
    });
    const users = repo();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      passwordHash: 'old-hash',
    });
    const refresh = repo();
    const service = createService({ otp, users, refresh });
    await expect(service.resetPassword(
      resetToken,
      'NewLongPassword!123',
      'NewLongPassword!123',
    )).resolves.toMatchObject({ revokedSessions: 1 });
  });
});
