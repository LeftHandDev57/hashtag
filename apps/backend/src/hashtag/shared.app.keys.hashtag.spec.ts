import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runSharedAppKeys } from '@gitroom/backend/hashtag/shared.app.keys';
import {
  ProviderCredentialService,
  SHARED_APP_CREDENTIALS,
} from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.service';
import { ProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.repository';
import { SharedProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/shared.provider.credential.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  findProviderAppKeys,
  getProviderAppKeys,
  MissingProviderAppKeys,
  withProviderAppKeys,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

// made-up values, never real keys
const SHARED_ID = '5550001';
const SHARED_SECRET = 'fake-shared-secret-of-lefthanddev';
const SHARED_CONFIG = '8880001';

const fakeTables = () => {
  const own: any[] = [];
  const shared: any[] = [];
  const pick = (row: any, select: any) =>
    row ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : null;
  return {
    own,
    shared,
    model: {
      providerCredential: {
        findUnique: async ({ where, select }: any) => {
          const key = where.organizationId_credentials;
          return pick(
            own.find((r) => r.organizationId === key.organizationId && r.credentials === key.credentials),
            select
          );
        },
      },
      sharedProviderCredential: {
        findUnique: async ({ where, select }: any) =>
          pick(shared.find((r) => r.credentials === where.credentials), select),
        findMany: async ({ select }: any) => shared.map((r) => pick(r, select)),
        upsert: async ({ where, update, create }: any) => {
          const row = shared.find((r) => r.credentials === where.credentials);
          if (row) Object.assign(row, update);
          else shared.push({ ...create });
          return { id: where.credentials };
        },
        deleteMany: async ({ where }: any) => {
          const before = shared.length;
          for (let i = shared.length - 1; i >= 0; i--) {
            if (shared[i].credentials === where.credentials) shared.splice(i, 1);
          }
          return { count: before - shared.length };
        },
      },
    },
  };
};

describe('shared app keys: the service', () => {
  let tables: ReturnType<typeof fakeTables>;
  let encryption: EncryptionService;
  let service: ProviderCredentialService;
  let logged: string[];

  beforeEach(async () => {
    tables = fakeTables();
    encryption = new EncryptionService();
    await encryption.onModuleInit();
    service = new ProviderCredentialService(
      new ProviderCredentialRepository(tables as any),
      encryption,
      new SharedProviderCredentialRepository(tables as any)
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

  const setShared = () =>
    service.setSharedAppKeys('facebook', {
      clientId: SHARED_ID,
      clientSecret: SHARED_SECRET,
      configId: SHARED_CONFIG,
    });

  it('allows only the Meta keys to be shared', () => {
    expect(SHARED_APP_CREDENTIALS).toEqual(['facebook']);
  });

  it('is used by a workspace without keys, and stored encrypted', async () => {
    await setShared();
    expect(tables.shared[0].clientSecret.startsWith('enc:v1:')).toBe(true);
    expect(JSON.stringify(tables.shared)).not.toContain(SHARED_SECRET);
    expect(
      await withProviderAppKeys('org-none', () => getProviderAppKeys('facebook'))
    ).toEqual({ clientId: SHARED_ID, clientSecret: SHARED_SECRET, configId: SHARED_CONFIG });
  });

  it("loses to the workspace's own row as a whole, never mixed", async () => {
    await setShared();
    tables.own.push({
      organizationId: 'org-b',
      credentials: 'facebook',
      clientId: '2002',
      clientSecret: await encryption.encrypt('fake-test-secret-b'),
      configId: null,
    });
    expect(await service.getAppKeys('org-b', 'facebook')).toEqual({
      clientId: '2002',
      clientSecret: 'fake-test-secret-b',
      configId: undefined,
    });
  });

  it('fails closed when neither is set', async () => {
    expect(await service.getAppKeys('org-none', 'facebook')).toBeUndefined();
    await expect(
      withProviderAppKeys('org-none', () => getProviderAppKeys('facebook'))
    ).rejects.toBeInstanceOf(MissingProviderAppKeys);
  });

  it('is never used for another network, even if a row exists', async () => {
    tables.shared.push({
      credentials: 'linkedin',
      clientId: SHARED_ID,
      clientSecret: await encryption.encrypt(SHARED_SECRET),
      configId: SHARED_CONFIG,
    });
    expect(await service.getAppKeys('org-none', 'linkedin')).toBeUndefined();
  });

  it('is never used outside a workspace', async () => {
    await setShared();
    expect(await findProviderAppKeys('facebook')).toBeUndefined();
    expect(await service.getAppKeys('', 'facebook')).toBeUndefined();
  });

  it('refuses without encryption, without a config id, or for another network', async () => {
    const hasProvider = vi.spyOn(encryption, 'hasProvider').mockReturnValue(false);
    await expect(setShared()).rejects.toThrow(/ENCRYPTION_PROVIDER/);
    hasProvider.mockRestore();
    vi.spyOn(encryption, 'canEncrypt').mockReturnValueOnce(false);
    await expect(setShared()).rejects.toThrow(/ENCRYPTION_PROVIDER/);
    await expect(
      service.setSharedAppKeys('facebook', { clientId: SHARED_ID, clientSecret: SHARED_SECRET, configId: ' ' })
    ).rejects.toThrow(/required/);
    await expect(
      service.setSharedAppKeys('linkedin', { clientId: SHARED_ID, clientSecret: SHARED_SECRET, configId: SHARED_CONFIG })
    ).rejects.toThrow(/not allowed/);
    await expect(service.unsetSharedAppKeys('linkedin')).rejects.toThrow(/not allowed/);
    expect(tables.shared).toHaveLength(0);
  });

  it('reports only set or not set, and never logs a value', async () => {
    expect(await service.sharedStatus()).toEqual({ facebook: false });
    await setShared();
    const status = await service.sharedStatus();
    expect(status).toEqual({ facebook: true });
    await service.unsetSharedAppKeys('facebook');
    expect(await service.sharedStatus()).toEqual({ facebook: false });
    const all = JSON.stringify(status) + logged.join('\n');
    for (const value of [SHARED_ID, SHARED_SECRET, SHARED_CONFIG, 'enc:v1:']) {
      expect(all).not.toContain(value);
    }
    expect(logged.some((l) => l.includes('Shared app keys set: facebook'))).toBe(true);
  });

  it('the missing-keys error names the network, never a value', async () => {
    const error = new MissingProviderAppKeys('facebook');
    expect(error.message).toContain('facebook');
    expect(error.message).not.toContain(SHARED_SECRET);
  });
});

describe('shared app keys: the operator command', () => {
  const service = () => ({
    sharedStatus: vi.fn(async () => ({ facebook: true })),
    setSharedAppKeys: vi.fn(async () => undefined),
    unsetSharedAppKeys: vi.fn(async () => true),
  });
  const run = async (argv: string[], stdin = '', svc = service()) => {
    const out: string[] = [];
    const code = await runSharedAppKeys(argv, async () => stdin, svc as any, (l) => out.push(l));
    return { code, out: out.join('\n'), svc };
  };

  it('status prints set or not set only', async () => {
    const { code, out } = await run(['status']);
    expect(code).toBe(0);
    expect(out).toBe('facebook: set');
  });

  it('set reads the secret from stdin and prints no value', async () => {
    const { code, out, svc } = await run(
      ['set', 'facebook', '--client-id', SHARED_ID, '--config-id', SHARED_CONFIG],
      `${SHARED_SECRET}\n`
    );
    expect(code).toBe(0);
    expect(svc.setSharedAppKeys).toHaveBeenCalledWith('facebook', {
      clientId: SHARED_ID,
      clientSecret: SHARED_SECRET,
      configId: SHARED_CONFIG,
    });
    for (const value of [SHARED_ID, SHARED_SECRET, SHARED_CONFIG]) {
      expect(out).not.toContain(value);
    }
  });

  it('refuses a secret given as an argument, and a missing config id', async () => {
    for (const argv of [
      ['set', 'facebook', '--client-id', SHARED_ID, '--config-id', SHARED_CONFIG, '--client-secret', SHARED_SECRET],
      ['set', 'facebook', '--client-id', SHARED_ID],
      ['set', 'facebook', '--client-id', '--config-id', SHARED_CONFIG],
      ['set'],
      ['nonsense'],
    ]) {
      const { code, out, svc } = await run(argv, SHARED_SECRET);
      expect(code, argv.join(' ')).toBe(2);
      expect(svc.setSharedAppKeys).not.toHaveBeenCalled();
      expect(out).not.toContain(SHARED_SECRET);
    }
  });

  it('unset clears it', async () => {
    const { code, out, svc } = await run(['unset', 'facebook']);
    expect(code).toBe(0);
    expect(svc.unsetSharedAppKeys).toHaveBeenCalledWith('facebook');
    expect(out).toBe('facebook: removed');
  });

  it('an unexpected error prints only its kind, never its message', async () => {
    const svc = service();
    svc.setSharedAppKeys.mockRejectedValue(
      Object.assign(new Error(`driver said ${SHARED_SECRET} ${SHARED_ID}`), { code: 'P2000' })
    );
    const { code, out } = await run(
      ['set', 'facebook', '--client-id', SHARED_ID, '--config-id', SHARED_CONFIG],
      SHARED_SECRET,
      svc
    );
    expect(code).toBe(1);
    expect(out).toBe('Failed (P2000).');
  });

  it('a refusal says why without a value (real service, no encryption)', async () => {
    const tables = fakeTables();
    const encryption = new EncryptionService();
    vi.spyOn(encryption, 'hasProvider').mockReturnValue(false);
    const real = new ProviderCredentialService(
      new ProviderCredentialRepository(tables as any),
      encryption,
      new SharedProviderCredentialRepository(tables as any)
    );
    const { code, out } = await run(
      ['set', 'facebook', '--client-id', SHARED_ID, '--config-id', SHARED_CONFIG],
      SHARED_SECRET,
      real as any
    );
    expect(code).toBe(1);
    expect(out).toMatch(/^Refused: .*ENCRYPTION_PROVIDER/);
    expect(out).not.toContain(SHARED_SECRET);
    expect(tables.shared).toHaveLength(0);
    vi.restoreAllMocks();
  });
});

describe('shared app keys: nothing but the operator command writes them', () => {
  const repo = process.cwd();
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (['node_modules', 'dist', '.next'].includes(name)) return [];
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });

  it('only the expected files reach the shared table or its setters', () => {
    const reach = /SharedProviderCredentialRepository|sharedProviderCredential|setSharedAppKeys|unsetSharedAppKeys|setShared\(|unsetShared\(/;
    const found = [join(repo, 'apps'), join(repo, 'libraries')]
      .flatMap(files)
      .filter((f) => /\.tsx?$/.test(f) && !/\.spec\.tsx?$/.test(f))
      .filter((f) => reach.test(readFileSync(f, 'utf8')))
      .map((f) => relative(repo, f))
      .sort();
    expect(found).toEqual([
      'apps/backend/src/hashtag/shared.app.keys.main.ts',
      'apps/backend/src/hashtag/shared.app.keys.ts',
      'libraries/nestjs-libraries/src/database/prisma/database.module.ts',
      'libraries/nestjs-libraries/src/database/prisma/provider-credentials/provider.credential.service.ts',
      'libraries/nestjs-libraries/src/database/prisma/provider-credentials/shared.provider.credential.repository.ts',
    ]);
  });

  it('no controller calls the shared setters', () => {
    const controllers = [join(repo, 'apps'), join(repo, 'libraries')]
      .flatMap(files)
      .filter((f) => /controller\.ts$/.test(f));
    expect(controllers.length).toBeGreaterThan(10);
    for (const f of controllers) {
      expect(readFileSync(f, 'utf8'), relative(repo, f)).not.toMatch(/setSharedAppKeys|unsetSharedAppKeys|SharedProviderCredential/);
    }
  });
});
