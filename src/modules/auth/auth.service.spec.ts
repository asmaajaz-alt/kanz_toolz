import { HttpException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';
import { OtpChallengeEntity, RefreshTokenEntity } from './entities/auth.entities';

function repository(initial: Record<string, unknown> = {}) {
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

type RepositoryMock = ReturnType<typeof repository>;

describe('AuthService', () => {
  const configValues: Record<string, unknown> = {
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

  const redis = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    incr: jest.fn().mockResolvedValue(1),
    expire: jest.fn().mockResolvedValue(1),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed-access-token') };

  function createService(overrides: Record<string, unknown> = {}) {
    const getOverride = <T>(key: string) => overrides[key] as T | undefined;
    const users = getOverride<RepositoryMock>('users') ?? repository();
    const roles = getOverride<RepositoryMock>('roles') ?? repository();
    roles.createQueryBuilder = jest.fn(() => ({
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    })) as never;
    const userRoles = getOverride<RepositoryMock>('userRoles') ?? repository();
    const permissions = getOverride<RepositoryMock>('permissions') ?? repository();
    const rolePermissions = getOverride<RepositoryMock>('rolePermissions') ?? repository();
    const otp = getOverride<RepositoryMock>('otp') ?? repository();
    const refresh = getOverride<RepositoryMock>('refresh') ?? repository();
    const employees = getOverride<RepositoryMock>('employees') ?? repository();
    const addresses = getOverride<RepositoryMock>('addresses') ?? repository();
    const dataSource = getOverride<{ transaction: jest.Mock }>('dataSource') ?? {
      transaction: jest.fn(async (work: (manager: unknown) => unknown) =>
        work({ getRepository: () => otp }),
      ),
    };
    const config = {
      getOrThrow: jest.fn((key: string) => configValues[key]),
    };
    const otpOutbox = getOverride<{ enqueue: jest.Mock }>('otpOutbox') ?? {
      enqueue: jest.fn().mockResolvedValue(undefined),
    };

    return {
      service: new AuthService(
        users as never,
        roles as never,
        userRoles as never,
        permissions as never,
        rolePermissions as never,
        otp as never,
        refresh as never,
        employees as never,
        addresses as never,
        dataSource as never,
        jwt as never,
        config as never,
        redis as never,
        otpOutbox as never,
      ),
      users,
      otp,
      refresh,
      dataSource,
      otpOutbox,
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    redis.get.mockResolvedValue(null);
    redis.set.mockResolvedValue('OK');
    redis.incr.mockResolvedValue(1);
    redis.expire.mockResolvedValue(1);
  });

  it('returns the same generic registration response for an existing phone', async () => {
    const users = repository();
    users.findOne.mockResolvedValue({ id: 'existing-user', phone: '+963912345678' });
    const { service, otpOutbox } = createService({ users });

    const result = await service.register({
      fullName: 'Test User',
      phone: '+963912345678',
      password: 'LongPassword!123',
      passwordConfirmation: 'LongPassword!123',
    });

    expect(result).toEqual({
      message: 'If this phone number is eligible, an OTP will be sent.',
      expiresIn: 300,
      resendCooldownSeconds: 60,
    });
    expect(otpOutbox.enqueue).not.toHaveBeenCalled();
  });

  it('persists only an OTP hash and enqueues encrypted delivery transactionally', async () => {
    const users = repository();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      phone: '+963912345678',
      status: 'ACTIVE',
      phoneVerifiedAt: null,
    });
    const otp = repository();
    const { service, dataSource, otpOutbox } = createService({ users, otp });

    const response = await service.resendOtp('+963912345678', 'REGISTER');
    const challenge = otp.save.mock.calls[0][0] as OtpChallengeEntity;
    const otpArgument = otpOutbox.enqueue.mock.calls[0][2] as string;

    expect(response.message).toBe('If this phone number is eligible, an OTP will be sent.');
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(challenge.codeHash).toBe(createHash('sha256').update(otpArgument).digest('hex'));
    expect(challenge.codeHash).not.toBe(otpArgument);
    expect(otpArgument).toMatch(/^\d{6}$/);
    expect(otpOutbox.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      otpArgument,
      'REGISTRATION',
    );
  });

  it('normalizes unknown and known password-reset request responses', async () => {
    const users = repository();
    users.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        phone: '+963912345678',
        status: 'ACTIVE',
        phoneVerifiedAt: new Date(),
      });
    const { service } = createService({ users });

    const unknown = await service.forgotPassword('+963912345678');
    const known = await service.forgotPassword('+963912345678');
    expect(unknown).toEqual(known);
  });

  it('hides expired and invalid OTP details behind one response', async () => {
    const otp = repository();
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
    const { service } = createService({ otp });

    await expect(service.verifyRegistrationOtp('+963912345678', '123456'))
      .rejects.toMatchObject({
        response: { code: 'OTP_INVALID_OR_EXPIRED' },
      });
  });

  it('blocks verification after five incorrect attempts', async () => {
    const otp = repository();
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
    const { service } = createService({ otp });

    await expect(service.verifyRegistrationOtp('+963912345678', '999999'))
      .rejects.toMatchObject({
        response: { code: 'OTP_INVALID_OR_EXPIRED' },
      });
    expect(otp.save).toHaveBeenCalledWith(expect.objectContaining({ attemptCount: 5 }));
  });

  it('rejects login rate-limit abuse', async () => {
    redis.incr.mockResolvedValue(11);
    const { service } = createService();
    await expect(service.login('+963912345678', 'wrong-password'))
      .rejects.toBeInstanceOf(HttpException);
  });

  it('uses the same credential error for an unknown phone', async () => {
    const { service } = createService();
    await expect(service.login('+963912345678', 'WrongPassword!123'))
      .rejects.toMatchObject({
        response: { code: 'INVALID_CREDENTIALS' },
      });
  });

  it('rejects an access token after its session is revoked', async () => {
    redis.get.mockResolvedValue('revoked');
    const { service, refresh } = createService();
    await expect(service.ensureAccessTokenActive({
      sub: 'user-1',
      jti: '7c1bb3e4-8aa3-4f4a-9cbd-1e4a934c98a2',
      exp: Math.floor(Date.now() / 1000) + 60,
      roles: [],
      permissions: [],
      employeeId: null,
    })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(refresh.findOne).not.toHaveBeenCalled();
  });

  it('checks the database when Redis has no cached token state', async () => {
    redis.get.mockResolvedValueOnce(null).mockResolvedValueOnce('active');
    const refresh = repository();
    refresh.findOne.mockResolvedValue({
      userId: 'user-1',
      accessJti: '7c1bb3e4-8aa3-4f4a-9cbd-1e4a934c98a2',
      accessExpiresAt: new Date(Date.now() + 60000),
      accessRevokedAt: null,
    } as RefreshTokenEntity);
    const users = repository();
    users.findOne.mockResolvedValue({
      id: 'user-1',
      status: 'ACTIVE',
      phoneVerifiedAt: new Date(),
      deletedAt: null,
    });
    const { service } = createService({ refresh, users });

    await expect(service.ensureAccessTokenActive({
      sub: 'user-1',
      jti: '7c1bb3e4-8aa3-4f4a-9cbd-1e4a934c98a2',
      exp: Math.floor(Date.now() / 1000) + 60,
      roles: [],
      permissions: [],
      employeeId: null,
    })).resolves.toBeUndefined();
    expect(refresh.findOne).toHaveBeenCalledWith({
      where: { accessJti: '7c1bb3e4-8aa3-4f4a-9cbd-1e4a934c98a2' },
    });
  });
});
