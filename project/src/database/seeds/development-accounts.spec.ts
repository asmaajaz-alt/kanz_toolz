import type { DataSource } from 'typeorm';
import {
  assertDevelopmentSeedTarget,
  developmentAccounts,
  seedDevelopmentAccounts,
} from './development-accounts';

const configuredEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DEV_SEED_ENABLED: 'true',
  DEV_SEED_ALLOW_KANZ_TOOLS: 'true',
  DEV_SEED_PASSWORD: 'fixture-only-placeholder',
};

function mockSource(database = 'kanz_tools', host = '127.0.0.1') {
  return {
    options: { type: 'postgres', database, host },
    initialize: jest.fn(),
    transaction: jest.fn(),
  };
}

describe('development seed target', () => {
  it.each(['127.0.0.1', 'localhost', '::1'])('allows the exact opted-in database on %s', (host) => {
    expect(assertDevelopmentSeedTarget(mockSource('kanz_tools', host) as unknown as DataSource, configuredEnv))
      .toBe(configuredEnv.DEV_SEED_PASSWORD);
  });

  it.each([
    ['DEV_SEED_ENABLED', undefined],
    ['DEV_SEED_ENABLED', 'false'],
    ['DEV_SEED_ALLOW_KANZ_TOOLS', undefined],
    ['DEV_SEED_ALLOW_KANZ_TOOLS', 'false'],
    ['DEV_SEED_ALLOW_KANZ_TOOLS', 'TRUE'],
    ['NODE_ENV', undefined],
    ['NODE_ENV', 'test'],
    ['NODE_ENV', 'staging'],
  ])('rejects kanz_tools when %s is %s', (key, value) => {
    const source = mockSource();
    expect(() => assertDevelopmentSeedTarget(source as unknown as DataSource, { ...configuredEnv, [key]: value }))
      .toThrow(/explicit opt-in/);
    expect(source.initialize).not.toHaveBeenCalled();
    expect(source.transaction).not.toHaveBeenCalled();
  });

  it.each(['192.0.2.10', 'postgres.example', 'localhost.example'])('rejects a non-loopback host %s', (host) => {
    expect(() => assertDevelopmentSeedTarget(mockSource('kanz_tools', host) as unknown as DataSource, configuredEnv))
      .toThrow(/loopback/);
  });

  it.each(['kanz_tools', 'kanz_fixture_dev', 'kanz_fixture_test'])(
    'rejects production with every opt-in enabled for %s before database access',
    async (database) => {
      const source = mockSource(database);
      const env = { ...configuredEnv, NODE_ENV: 'production' };
      expect(() => assertDevelopmentSeedTarget(source as unknown as DataSource, env)).toThrow(/explicit opt-in/);
      await expect(seedDevelopmentAccounts(source as unknown as DataSource, env)).rejects.toThrow(/explicit opt-in/);
      expect(source.initialize).not.toHaveBeenCalled();
      expect(source.transaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['kanz_fixture_dev', 'development'],
    ['kanz_fixture_test', 'test'],
  ])('preserves the disposable database rule for %s', (database, mode) => {
    const env = { ...configuredEnv, NODE_ENV: mode, DEV_SEED_ALLOW_KANZ_TOOLS: undefined };
    expect(assertDevelopmentSeedTarget(mockSource(database) as unknown as DataSource, env))
      .toBe(configuredEnv.DEV_SEED_PASSWORD);
  });

  it.each(['kanz_tools_copy', 'KANZ_TOOLS', 'another_database'])('does not extend the exception to %s', (database) => {
    expect(() => assertDevelopmentSeedTarget(mockSource(database) as unknown as DataSource, configuredEnv))
      .toThrow(/explicit opt-in/);
  });
});

describe('existing records with an opted-in target', () => {
  function mockTransaction(rows: { id: string; phone: string; passwordHash: string; status: string }[]) {
    const source = mockSource();
    const repository = {
      findOneBy: jest.fn(({ id }: { id: string }) => rows.find((row) => row.id === id) ?? null),
      insert: jest.fn().mockRejectedValue(new Error('Unique phone conflict')),
      update: jest.fn(),
      delete: jest.fn(),
    };
    source.transaction.mockImplementation((run: (manager: unknown) => Promise<number>) =>
      run({ query: jest.fn(), getRepository: () => repository }));
    return { source, repository };
  }

  it('skips all matching fixtures and leaves existing fixture and unrelated rows untouched', async () => {
    const rows = [
      ...developmentAccounts.map(({ id, phone }) => ({ id, phone, passwordHash: 'fixture-hash', status: 'SUSPENDED' })),
      { id: 'unrelated', phone: '+12025550199', passwordHash: 'unrelated-hash', status: 'ACTIVE' },
    ];
    const before = structuredClone(rows);
    const { source, repository } = mockTransaction(rows);
    await expect(seedDevelopmentAccounts(source as unknown as DataSource, configuredEnv)).resolves.toBe(0);
    expect(repository.findOneBy).toHaveBeenCalledTimes(developmentAccounts.length);
    expect(repository.insert).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
    expect(rows).toEqual(before);
  });

  it('rejects an existing fixture UUID belonging to a different phone without writes', async () => {
    const rows = [{
      id: developmentAccounts[0].id, phone: '+12025550199', passwordHash: 'unrelated-hash', status: 'ACTIVE',
    }];
    const { source, repository } = mockTransaction(rows);
    await expect(seedDevelopmentAccounts(source as unknown as DataSource, configuredEnv))
      .rejects.toThrow('Development user identity collision');
    expect(repository.insert).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('propagates a unique-phone conflict without overwriting the unrelated user', async () => {
    const rows = [{
      id: 'unrelated', phone: developmentAccounts[0].phone, passwordHash: 'unrelated-hash', status: 'ACTIVE',
    }];
    const before = structuredClone(rows);
    const { source, repository } = mockTransaction(rows);
    await expect(seedDevelopmentAccounts(source as unknown as DataSource, configuredEnv))
      .rejects.toThrow('Unique phone conflict');
    expect(repository.insert).toHaveBeenCalledTimes(1);
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
    expect(rows).toEqual(before);
  });
});
