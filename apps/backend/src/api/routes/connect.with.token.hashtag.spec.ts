import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// REDIS_URL is unset in the tests: this is the app's own in-memory client
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { NoAuthIntegrationsController } from '@gitroom/backend/api/routes/no.auth.integrations.controller';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { providerAppKeysOrganization } from '@gitroom/nestjs-libraries/integrations/provider.app.keys';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const TOKEN = 'EAAG' + 'y'.repeat(120);
let encryption: EncryptionService;
let seen: { org?: string; tokens: string[]; oauth: number };
let sets: any[][];

const tick = () => new Promise((r) => setTimeout(r, 2));

// stops the connect right after authentication unless `details` is given
const fakeProvider = (opts: { withToken?: boolean; details?: any } = {}) => ({
  identifier: 'instagram',
  isBetweenSteps: true,
  multiAdd: false,
  authenticate: async () => {
    seen.oauth++;
    seen.org = providerAppKeysOrganization();
    throw new NotEnoughScopes('stop here');
  },
  ...(opts.withToken === false
    ? {}
    : {
        authenticateWithToken: async (token: string) => {
          seen.org = providerAppKeysOrganization();
          seen.tokens.push(token);
          await tick();
          if (!opts.details) {
            throw new NotEnoughScopes('stop here');
          }
          return opts.details;
        },
      }),
  pages: async () => [
    { id: 'ig-1', pageId: 'p-1', name: 'Page', access_token: 'PAGE-TOKEN-SECRET' },
  ],
});

const manager = (provider: any) =>
  ({
    getAllowedSocialsIntegrations: () => ['instagram', 'bluesky'],
    getSocialIntegration: (id: string) =>
      id === 'instagram' ? provider : { identifier: id },
  } as any);

// the browser that asked for the connection carries this cookie (upstream)
const request = (browser = 'browser-a') => ({ cookies: { connect: browser } }) as any;

const startPaste = (provider: any, integration = 'instagram') =>
  new IntegrationsController(
    manager(provider),
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    encryption
  ).connectWithToken(
    { id: 'org-a' } as any,
    integration,
    { token: ` ${TOKEN} ` },
    request(),
    { cookie: () => {} } as any
  );

const noAuth = (provider: any, extra: { integrationService?: any; permissions?: any; refresh?: any } = {}) =>
  new NoAuthIntegrationsController(
    manager(provider),
    extra.integrationService || ({} as any),
    extra.refresh || ({} as any),
    { getOrgById: async (id: string) => ({ id, createdAt: new Date() }) } as any,
    extra.permissions || ({} as any),
    encryption
  );

describe('connect a channel with a pasted token', () => {
  beforeAll(async () => {
    encryption = new EncryptionService();
    await encryption.onModuleInit();
  });

  beforeEach(() => {
    seen = { tokens: [], oauth: 0 };
    sets = [];
    const set = ioRedis.set.bind(ioRedis);
    vi.spyOn(ioRedis, 'set').mockImplementation(async (...args: any[]) => {
      sets.push(args);
      return (set as any)(...args);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the token encrypted, for 10 minutes, under a one-time state', async () => {
    const { state } = await startPaste(fakeProvider());
    expect(await ioRedis.get(`organization:${state}`)).toBe('org-a');
    expect(await ioRedis.get(`provider:${state}`)).toBe('instagram');
    const pasted = sets.find((s) => s[0] === `pasted:${state}`)!;
    expect(pasted.slice(2)).toEqual(['EX', 600]);
    expect(String(pasted[1]).startsWith('enc:v1:')).toBe(true);
    // the state itself was claimed with SET NX
    expect(sets.find((s) => s[0] === `organization:${state}`)).toContain('NX');
    expect(JSON.stringify(sets)).not.toContain(TOKEN);
  });

  it('refuses channels that cannot take a token', async () => {
    await expect(startPaste(fakeProvider({ withToken: false }))).rejects.toMatchObject({ status: 400 });
    await expect(startPaste(fakeProvider(), 'not-allowed')).rejects.toMatchObject({ status: 400 });
    expect(sets).toEqual([]);
  });

  it("connects in the starting workspace's scope, with the token, once", async () => {
    const provider = fakeProvider();
    const { state } = await startPaste(provider);
    const connect = () =>
      noAuth(provider).connectSocialMedia('instagram', { state, code: 'pasted', timezone: 'UTC' } as any, request());

    await expect(connect()).rejects.toBeInstanceOf(NotEnoughScopes);
    expect(seen.org).toBe('org-a');
    expect(seen.tokens).toEqual([TOKEN]);
    expect(seen.oauth).toBe(0);
    expect(await ioRedis.get(`pasted:${state}`)).toBeFalsy();

    // the same state can't connect again
    await expect(connect()).rejects.toMatchObject({ status: 400 });
    expect(seen.tokens).toHaveLength(1);
  });

  it('a browser that did not paste the token is asked first, and the token stays unused', async () => {
    const provider = fakeProvider();
    const { state } = await startPaste(provider);
    await expect(
      noAuth(provider).connectSocialMedia('instagram', { state, code: 'pasted', timezone: 'UTC' } as any, request('browser-b'))
    ).rejects.toMatchObject({ status: 428 });
    expect(seen.tokens).toEqual([]);
    expect(await ioRedis.get(`pasted:${state}`)).toBeTruthy();
  });

  it('a browser asked to confirm can then connect, once', async () => {
    const provider = fakeProvider({ withToken: false });
    await ioRedis.set('organization:shared1', 'org-b');
    await ioRedis.set('login:shared1', 'verifier');
    await ioRedis.set('provider:shared1', 'instagram');
    await ioRedis.set('browser:shared1', 'browser-a');
    const connect = (confirmed: boolean) =>
      noAuth(provider).connectSocialMedia(
        'instagram',
        { state: 'shared1', code: 'c', timezone: 'UTC', confirmed } as any,
        request('browser-b')
      );

    await expect(connect(false)).rejects.toMatchObject({ status: 428 });
    expect(seen.oauth).toBe(0);
    await Promise.allSettled([connect(true), connect(true)]);
    expect(seen.oauth).toBe(1);
  });

  it('two requests racing with one pasted state: only one reaches the provider', async () => {
    const provider = fakeProvider();
    const { state } = await startPaste(provider);
    const results = await Promise.allSettled(
      [1, 2, 3].map(() =>
        noAuth(provider).connectSocialMedia('instagram', { state, code: 'pasted', timezone: 'UTC' } as any, request())
      )
    );
    expect(seen.tokens).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected' && (r.reason as any)?.status === 400)).toHaveLength(2);
  });

  it('two OAuth callbacks racing with one state: only one reaches the provider', async () => {
    const provider = fakeProvider({ withToken: false });
    await ioRedis.set('organization:race1', 'org-b');
    await ioRedis.set('login:race1', 'verifier');
    await ioRedis.set('provider:race1', 'instagram');
    await ioRedis.set('browser:race1', 'browser-a');
    await Promise.allSettled(
      [1, 2, 3].map(() =>
        noAuth(provider).connectSocialMedia('instagram', { state: 'race1', code: 'c', timezone: 'UTC' } as any, request())
      )
    );
    expect(seen.oauth).toBe(1);
    expect(seen.org).toBe('org-b');
  });

  it('an OAuth callback runs in the starting workspace scope', async () => {
    const provider = fakeProvider({ withToken: false });
    await ioRedis.set('organization:s1', 'org-b');
    await ioRedis.set('login:s1', 'verifier');
    await ioRedis.set('provider:s1', 'instagram');
    await ioRedis.set('browser:s1', 'browser-a');
    await expect(
      noAuth(provider).connectSocialMedia('instagram', { state: 's1', code: 'c', timezone: 'UTC' } as any, request())
    ).rejects.toBeInstanceOf(NotEnoughScopes);
    expect(seen.org).toBe('org-b');
  });

  it('answers a connect with the pages but never their access tokens', async () => {
    const provider = fakeProvider({
      details: { id: '42', name: 'System user', accessToken: TOKEN, refreshToken: TOKEN, expiresIn: 1000, picture: '', username: '' },
    });
    const { state } = await startPaste(provider);
    const answer: any = await noAuth(provider, {
      integrationService: {
        migrateIntegrationOnConnect: async () => {},
        getIntegrationByInternalId: async () => null,
        createOrUpdateIntegration: async () => ({ id: 'ch-1', token: TOKEN, refreshToken: TOKEN, name: 'System user' }),
        saveScopes: async () => {},
        getIntegrationsList: async () => [],
      },
      permissions: {
        check: async () => ({ can: () => true }),
        channelsLeft: async () => undefined,
      },
      refresh: { startRefreshWorkflow: async () => {} },
    }).connectSocialMedia('instagram', { state, code: 'pasted', timezone: '0' } as any, request());

    expect(answer.id).toBe('ch-1');
    expect(answer.pages).toEqual([{ id: 'ig-1', pageId: 'p-1', name: 'Page' }]);
    const sent = JSON.stringify(answer);
    expect(sent).not.toContain('PAGE-TOKEN-SECRET');
    expect(sent).not.toContain(TOKEN);
  });
});
