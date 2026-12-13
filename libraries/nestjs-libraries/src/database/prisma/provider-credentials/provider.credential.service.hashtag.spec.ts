import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderCredentialService } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.service';
import { ProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.repository';
import { SharedProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/shared.provider.credential.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  getProviderAppKeys,
  MissingProviderAppKeys,
  withProviderAppKeys,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

// The repository over an in-memory table, with the same where clauses
// (organizationId + credentials) as the Prisma one
const fakePrisma = () => {
  const rows: any[] = [];
  const hooks: { beforeCreate?: () => Promise<void> } = {};
  const find = (where: any) => {
    const key = where.organizationId_credentials || where;
    return rows.find(
      (r) =>
        r.organizationId === key.organizationId &&
        r.credentials === key.credentials
    );
  };
  const pick = (row: any, select?: any) =>
    row && select
      ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]))
      : row;
  return {
    rows,
    hooks,
    model: {
      providerCredential: {
        findUnique: async ({ where, select }: any) => pick(find(where), select),
        findMany: async ({ where, select }: any) =>
          rows
            .filter((r) => r.organizationId === where.organizationId)
            .map((r) => pick(r, select)),
        upsert: async ({ where, update, create }: any) => {
          const row = find(where);
          if (row) {
            Object.assign(row, update, { updatedAt: new Date() });
            return { id: row.id };
          }
          const added = {
            id: `id-${rows.length}`,
            configId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...create,
          };
          rows.push(added);
          return { id: added.id };
        },
        updateMany: async ({ where, data }: any) => {
          const matching = rows.filter(
            (r) =>
              r.organizationId === where.organizationId &&
              r.credentials === where.credentials
          );
          for (const row of matching) {
            Object.assign(row, data, { updatedAt: new Date() });
          }
          return { count: matching.length };
        },
        create: async ({ data }: any) => {
          await hooks.beforeCreate?.();
          if (find(data)) {
            throw Object.assign(new Error('Unique constraint failed'), {
              code: 'P2002',
            });
          }
          rows.push({
            id: `id-${rows.length}`,
            configId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          });
          return { id: `id-${rows.length - 1}` };
        },
        deleteMany: async ({ where }: any) => {
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i--) {
            if (
              rows[i].organizationId === where.organizationId &&
              rows[i].credentials === where.credentials
            ) {
              rows.splice(i, 1);
            }
          }
          return { count: before - rows.length };
        },
      },
    },
  };
};

const SECRET_A = 'fake-test-secret-of-workspace-a';
const SECRET_B = 'fake-test-secret-of-workspace-b';

describe('ProviderCredentialService', () => {
  let prisma: ReturnType<typeof fakePrisma>;
  let encryption: EncryptionService;
  let service: ProviderCredentialService;
  let logged: string[];

  beforeEach(async () => {
    prisma = fakePrisma();
    encryption = new EncryptionService();
    await encryption.onModuleInit();
    service = new ProviderCredentialService(
      new ProviderCredentialRepository(prisma as any),
      encryption,
      // no shared app here: these tests are about each workspace's own keys
      new SharedProviderCredentialRepository({
        model: {
          sharedProviderCredential: {
            findUnique: async () => null,
            findMany: async () => [],
          },
        },
      } as any)
    );
    service.onModuleInit();

    logged = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: any[]) => {
        logged.push(args.map((a) => String(a)).join(' '));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores the secret encrypted and gives it back decrypted only to the resolver', async () => {
    await service.saveCredentials('org-a', 'user-a', 'facebook', {
      clientId: '111',
      clientSecret: SECRET_A,
      configId: '999',
    });

    const [row] = prisma.rows;
    expect(row.clientSecret.startsWith('enc:v1:')).toBe(true);
    expect(JSON.stringify(prisma.rows)).not.toContain(SECRET_A);

    const keys = await withProviderAppKeys('org-a', () =>
      getProviderAppKeys('facebook')
    );
    expect(keys).toEqual({
      clientId: '111',
      clientSecret: SECRET_A,
      configId: '999',
    });
  });

  it('keeps each workspace to its own keys', async () => {
    await service.saveCredentials('org-a', 'user-a', 'facebook', {
      clientId: '111',
      clientSecret: SECRET_A,
    });

    // B has none yet: no fallback to A's (or to the environment's)
    expect(await service.listCredentials('org-b')).toEqual([]);
    expect(await service.getAppKeys('org-b', 'facebook')).toBeUndefined();
    await expect(
      withProviderAppKeys('org-b', () => getProviderAppKeys('facebook'))
    ).rejects.toBeInstanceOf(MissingProviderAppKeys);

    await service.saveCredentials('org-b', 'user-b', 'facebook', {
      clientId: '222',
      clientSecret: SECRET_B,
    });
    const [a, b] = await Promise.all([
      withProviderAppKeys('org-a', () => getProviderAppKeys('facebook')),
      withProviderAppKeys('org-b', () => getProviderAppKeys('facebook')),
    ]);
    expect(a.clientSecret).toBe(SECRET_A);
    expect(b.clientSecret).toBe(SECRET_B);

    // deleting B's keys leaves A's
    await service.deleteCredentials('org-b', 'user-b', 'facebook');
    expect(await service.getAppKeys('org-b', 'facebook')).toBeUndefined();
    expect((await service.getAppKeys('org-a', 'facebook'))?.clientId).toBe(
      '111'
    );
  });

  it('never returns or logs the secret', async () => {
    await service.saveCredentials('org-a', 'user-a', 'facebook', {
      clientId: '111',
      clientSecret: SECRET_A,
      configId: '999',
    });
    const list = await service.listCredentials('org-a');
    await service.deleteCredentials('org-a', 'user-a', 'facebook');

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      credentials: 'facebook',
      clientId: '111',
      configId: '999',
      secretEnd: SECRET_A.slice(-4),
    });
    expect(Object.keys(list[0])).not.toContain('clientSecret');
    expect(JSON.stringify(list)).not.toContain(SECRET_A);
    expect(JSON.stringify(list)).not.toContain('enc:v1:');

    // the change is logged (who, which keys), the value never is
    expect(logged.some((l) => l.includes('App keys saved'))).toBe(true);
    expect(logged.some((l) => l.includes('App keys removed'))).toBe(true);
    expect(logged.join('\n')).not.toContain(SECRET_A);
  });

  it('keeps the saved secret when an update leaves it empty', async () => {
    await service.saveCredentials('org-a', 'user-a', 'facebook', {
      clientId: '111',
      clientSecret: SECRET_A,
    });
    await service.saveCredentials('org-a', 'user-a2', 'facebook', {
      clientId: '112',
      clientSecret: '',
      configId: '',
    });
    expect(await service.getAppKeys('org-a', 'facebook')).toEqual({
      clientId: '112',
      clientSecret: SECRET_A,
      configId: undefined,
    });
    expect(prisma.rows[0].updatedById).toBe('user-a2');
  });

  it('refuses new keys without a secret', async () => {
    await expect(
      service.saveCredentials('org-a', 'user-a', 'facebook', {
        clientId: '111',
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(prisma.rows).toHaveLength(0);
  });

  it('does not create a row without a secret when the keys were removed meanwhile', async () => {
    await service.saveCredentials('org-a', 'user-a', 'facebook', {
      clientId: '111',
      clientSecret: SECRET_A,
    });
    // the service saw the row, then another request removed it
    const repository = (service as any)._providerCredentialRepository;
    const getCredentials = repository.getCredentials.bind(repository);
    repository.getCredentials = async (...args: any[]) => {
      const row = await getCredentials(...args);
      prisma.rows.splice(0, prisma.rows.length);
      return row;
    };
    await expect(
      service.saveCredentials('org-a', 'user-a', 'facebook', {
        clientId: '112',
        clientSecret: '',
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(prisma.rows).toHaveLength(0);
  });

  it('turns a lost create race into an update', async () => {
    // another request creates the row between this one's update and create
    prisma.hooks.beforeCreate = async () => {
      prisma.hooks.beforeCreate = undefined;
      await service.saveCredentials('org-a', 'user-other', 'facebook', {
        clientId: '111',
        clientSecret: SECRET_B,
      });
    };
    await service.saveCredentials('org-a', 'user-a', 'facebook', {
      clientId: '222',
      clientSecret: SECRET_A,
    });
    expect(prisma.rows).toHaveLength(1);
    expect(await service.getAppKeys('org-a', 'facebook')).toMatchObject({
      clientId: '222',
      clientSecret: SECRET_A,
    });
  });

  it('refuses to store a secret without encryption', async () => {
    vi.spyOn(encryption, 'hasProvider').mockReturnValue(false);
    await expect(
      service.saveCredentials('org-a', 'user-a', 'facebook', {
        clientId: '111',
        clientSecret: SECRET_A,
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(prisma.rows).toHaveLength(0);
  });
});
