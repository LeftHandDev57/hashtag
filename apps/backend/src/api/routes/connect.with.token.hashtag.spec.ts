import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Redis as a map, with the expiry kept for the checks
const redis = new Map<string, { value: string; ttl?: number }>();
vi.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    get: async (key: string) => redis.get(key)?.value ?? null,
    set: async (key: string, value: string, _ex?: string, ttl?: number) => {
      redis.set(key, { value, ttl });
      return 'OK';
    },
    del: async (key: string) => (redis.delete(key) ? 1 : 0),
  },
}));

import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { providerAppKeysOrganization } from '@gitroom/nestjs-libraries/integrations/provider.app.keys';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const TOKEN = 'EAAG' + 'y'.repeat(120);
let encryption: EncryptionService;
let seen: { org?: string; token?: string; oauth?: boolean };

const fakeProvider = (withToken = true) => ({
  identifier: 'instagram',
  isBetweenSteps: true,
  authenticate: async () => {
    seen.oauth = true;
    throw new NotEnoughScopes('stop here');
  },
  ...(withToken
    ? {
        authenticateWithToken: async (token: string) => {
          seen.org = providerAppKeysOrganization();
          seen.token = token;
          // stops the connect here: the rest is upstream's save path
          throw new NotEnoughScopes('stop here');
        },
      }
    : {}),
});

const manager = (provider: any) =>
  ({
    getAllowedSocialsIntegrations: () => ['instagram', 'bluesky'],
    getSocialIntegration: (id: string) =>
      id === 'instagram' ? provider : { identifier: id },
  } as any);

describe('connect a channel with a pasted token', () => {
  beforeAll(async () => {
    encryption = new EncryptionService();
    await encryption.onModuleInit();
  });

  beforeEach(() => {
    redis.clear();
    seen = {};
  });

  const start = (provider: any, integration = 'instagram') =>
    new IntegrationsController(
      manager(provider),
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      encryption
    ).connectWithToken({ id: 'org-a' } as any, integration, { token: ` ${TOKEN} ` });

  it('keeps the token encrypted, for 10 minutes, under a one-time state', async () => {
    const { state } = await start(fakeProvider());
    expect(redis.get(`organization:${state}`)?.value).toBe('org-a');
    expect(redis.get(`provider:${state}`)?.value).toBe('instagram');
    const stored = redis.get(`pasted:${state}`)!;
    expect(stored.ttl).toBe(600);
    expect(stored.value.startsWith('enc:v1:')).toBe(true);
    expect([...redis.values()].map((v) => v.value).join('\n')).not.toContain(TOKEN);
  });

  it('refuses channels that cannot take a token', async () => {
    await expect(start(fakeProvider(false))).rejects.toMatchObject({ status: 400 });
    await expect(start(fakeProvider(), 'not-allowed')).rejects.toMatchObject({ status: 400 });
    expect(redis.size).toBe(0);
  });

  it("connects in the starting workspace's scope, with the token, once", async () => {
    const provider = fakeProvider();
    const { state } = await start(provider);
    const noAuth = new NoAuthIntegrationsController(
      manager(provider),
      {} as any,
      {} as any,
      { getOrgById: async (id: string) => ({ id, createdAt: new Date() }) } as any,
      {} as any,
      encryption
    );
    const connect = () =>
      noAuth.connectSocialMedia('instagram', { state, code: 'pasted', timezone: 'UTC' } as any);

    await expect(connect()).rejects.toBeInstanceOf(NotEnoughScopes);
    expect(seen.org).toBe('org-a');
    expect(seen.token).toBe(TOKEN);
    expect(seen.oauth).toBeUndefined();
    expect(redis.has(`pasted:${state}`)).toBe(false);

    // the same state can't connect again
    seen = {};
    await expect(connect()).rejects.toMatchObject({ status: 400 });
    expect(seen.token).toBeUndefined();
  });

  it('an OAuth callback also runs in the starting workspace scope', async () => {
    let orgSeen: string | undefined;
    const provider = {
      ...fakeProvider(false),
      authenticate: async () => {
        orgSeen = providerAppKeysOrganization();
        throw new NotEnoughScopes('stop here');
      },
    };
    redis.set('organization:s1', { value: 'org-b' });
    redis.set('login:s1', { value: 'verifier' });
    redis.set('provider:s1', { value: 'instagram' });
    const noAuth = new NoAuthIntegrationsController(
      manager(provider),
      {} as any,
      {} as any,
      { getOrgById: async (id: string) => ({ id, createdAt: new Date() }) } as any,
      {} as any,
      encryption
    );
    await expect(
      noAuth.connectSocialMedia('instagram', { state: 's1', code: 'c', timezone: 'UTC' } as any)
    ).rejects.toBeInstanceOf(NotEnoughScopes);
    expect(orgSeen).toBe('org-b');
  });
});
