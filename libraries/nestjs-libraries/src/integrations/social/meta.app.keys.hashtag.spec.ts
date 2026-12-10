import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FacebookProvider } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import {
  MissingProviderAppKeys,
  setProviderAppKeysLoader,
  withProviderAppKeys,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';
import { NotEnoughScopes } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const WORKSPACE_KEYS: Record<string, any> = {
  // org-a: classic dialog; org-b: a Login for Business configuration
  'org-a': { clientId: '1001', clientSecret: 'secret-of-app-a-000000000000001' },
  'org-b': { clientId: '2002', clientSecret: 'secret-of-app-b-000000000000002', configId: '777' },
};
const TOKEN = 'EAAG' + 'x'.repeat(120);

// A fake Graph API: every request is recorded; debug_token answers from `debug`
let requests: string[];
let debug: any;
const graph = async (input: any) => {
  const url = String(input);
  requests.push(url);
  const json = (body: any) => ({ json: async () => body });
  if (url.includes('/debug_token')) {
    return json({ data: debug });
  }
  if (url.includes('/oauth/access_token')) {
    return json({ access_token: TOKEN, expires_in: 5183944 });
  }
  if (url.includes('/me/permissions')) {
    return json({ data: [] });
  }
  if (url.includes('/me?')) {
    return json({ id: '42', name: 'Left Hand Dev', picture: { data: { url: 'https://pic' } } });
  }
  return json({});
};

const providers = [new FacebookProvider(), new InstagramProvider()];

describe('Meta providers read the workspace app keys', () => {
  beforeEach(() => {
    requests = [];
    debug = undefined;
    setProviderAppKeysLoader(async (org, credentials) =>
      credentials === 'facebook' ? WORKSPACE_KEYS[org] : undefined
    );
    vi.stubGlobal('fetch', vi.fn(graph));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  for (const provider of providers) {
    describe(provider.identifier, () => {
      it('shares the Meta key set and can take a pasted token', () => {
        expect(provider.appCredentials?.id).toBe('facebook');
        expect(typeof provider.authenticateWithToken).toBe('function');
      });

      it('refuses to start without workspace keys, never using the env ones', async () => {
        await expect(provider.generateAuthUrl()).rejects.toBeInstanceOf(
          MissingProviderAppKeys
        );
        await expect(
          withProviderAppKeys('org-none', () => provider.generateAuthUrl())
        ).rejects.toBeInstanceOf(MissingProviderAppKeys);
        await expect(
          withProviderAppKeys('org-none', () =>
            provider.authenticate({ code: 'c', codeVerifier: 'v', refresh: '' })
          )
        ).rejects.toBeInstanceOf(MissingProviderAppKeys);
        expect(requests.join('\n')).not.toContain('ENV-APP-ID');
      });

      it('opens the classic dialog with the workspace app', async () => {
        const { url } = await withProviderAppKeys('org-a', () =>
          provider.generateAuthUrl()
        );
        const params = new URL(url).searchParams;
        expect(params.get('client_id')).toBe('1001');
        expect(params.get('scope')).toBeTruthy();
        expect(params.get('config_id')).toBeNull();
        expect(url).not.toContain('ENV-APP-ID');
      });

      it('opens the Login for Business dialog when the workspace has a configuration', async () => {
        const { url } = await withProviderAppKeys('org-b', () =>
          provider.generateAuthUrl()
        );
        const params = new URL(url).searchParams;
        expect(params.get('client_id')).toBe('2002');
        expect(params.get('config_id')).toBe('777');
        expect(params.get('response_type')).toBe('code');
        expect(params.get('scope')).toBeNull();
      });

      it('exchanges a configuration code with the workspace app and keeps its token', async () => {
        debug = { is_valid: true, app_id: '2002', expires_at: 0, scopes: provider.tokenScopes };
        const auth = await withProviderAppKeys('org-b', () =>
          provider.authenticate({ code: 'the-code', codeVerifier: 'v', refresh: '' })
        );
        const exchange = requests.find((r) => r.includes('/oauth/access_token'))!;
        expect(exchange).toContain('client_id=2002');
        expect(exchange).toContain(encodeURIComponent(WORKSPACE_KEYS['org-b'].clientSecret));
        // a system-user token is not exchanged for a 60-day one
        expect(requests.some((r) => r.includes('fb_exchange_token'))).toBe(false);
        expect(auth.accessToken).toBe(TOKEN);
        expect(auth.expiresIn).toBeGreaterThan(9 * 365 * 24 * 3600);
      });

      it('accepts a pasted token of the workspace app with the needed permissions', async () => {
        debug = { is_valid: true, app_id: '1001', expires_at: 0, scopes: provider.tokenScopes };
        const auth = await withProviderAppKeys('org-a', () =>
          provider.authenticateWithToken!(TOKEN)
        );
        expect(auth).toMatchObject({ id: '42', name: 'Left Hand Dev', accessToken: TOKEN });
        expect(auth.expiresIn).toBeGreaterThan(9 * 365 * 24 * 3600);
        // checked with the workspace's own app token
        const check = requests.find((r) => r.includes('/debug_token'))!;
        expect(check).toContain(
          encodeURIComponent(`1001|${WORKSPACE_KEYS['org-a'].clientSecret}`)
        );
      });

      it('keeps the expiry of a token that has one', async () => {
        const inAWeek = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
        debug = { is_valid: true, app_id: '1001', expires_at: inAWeek, scopes: provider.tokenScopes };
        const auth = await withProviderAppKeys('org-a', () =>
          provider.authenticateWithToken!(TOKEN)
        );
        expect(auth.expiresIn).toBeGreaterThan(6 * 24 * 3600);
        expect(auth.expiresIn).toBeLessThanOrEqual(7 * 24 * 3600);
      });

      it("refuses another app's token, even another workspace's", async () => {
        debug = { is_valid: true, app_id: '2002', expires_at: 0, scopes: provider.tokenScopes };
        const refused = withProviderAppKeys('org-a', () =>
          provider.authenticateWithToken!(TOKEN)
        );
        await expect(refused).rejects.toBeInstanceOf(NotEnoughScopes);
        await expect(refused).rejects.not.toMatchObject({
          message: expect.stringContaining(TOKEN),
        });
      });

      it('refuses an invalid token and one without the permissions', async () => {
        debug = { is_valid: false, app_id: '1001' };
        await expect(
          withProviderAppKeys('org-a', () => provider.authenticateWithToken!(TOKEN))
        ).rejects.toBeInstanceOf(NotEnoughScopes);

        debug = { is_valid: true, app_id: '1001', expires_at: 0, scopes: ['pages_show_list'] };
        const missing = withProviderAppKeys('org-a', () =>
          provider.authenticateWithToken!(TOKEN)
        );
        await expect(missing).rejects.toBeInstanceOf(NotEnoughScopes);
        await expect(missing).rejects.toMatchObject({
          message: expect.stringContaining('missing these permissions'),
        });
      });

      it('refuses a webhook: it carries no workspace to check against', async () => {
        const verified = await provider.automationVerification!({
          method: 'POST',
          headers: { 'x-hub-signature-256': 'sha256=00' },
          query: {},
          rawBody: Buffer.from('{}'),
        } as any);
        expect(verified).toBe(false);
      });
    });
  }

  it("subscribes a channel to automations with its own workspace's app, from anywhere", async () => {
    const used: string[] = [];
    const spy = vi
      .spyOn(FacebookProvider, 'metaSubscribe')
      .mockImplementation(async (_fetch: any, _type: any, _token: any, appId: any) => {
        used.push(String(appId));
        return undefined as any;
      });
    const channelOfB = { organizationId: 'org-b', token: TOKEN } as any;
    for (const provider of providers) {
      // the orchestrator: no request around it
      await provider.subscribeToAutomations!(channelOfB);
      // a caller inside workspace A's request still uses B's app for B's page
      await withProviderAppKeys('org-a', () =>
        provider.subscribeToAutomations!(channelOfB)
      );
    }
    spy.mockRestore();
    expect(used.length).toBeGreaterThanOrEqual(4);
    expect(new Set(used)).toEqual(new Set(['2002']));
  });

  it("asks Meta about granted scopes with the channel's own workspace app only", async () => {
    debug = { is_valid: true, app_id: '1001', scopes: ['a', 'b'] };
    expect(await FacebookProvider.metaGrantedScopes(TOKEN)).toBeUndefined();
    expect(
      await withProviderAppKeys('org-a', () => FacebookProvider.metaGrantedScopes(TOKEN))
    ).toEqual(['a', 'b']);
    // the token belongs to app 1001, org-b's app is 2002: Meta's answer is not used
    expect(
      await withProviderAppKeys('org-b', () => FacebookProvider.metaGrantedScopes(TOKEN))
    ).toBeUndefined();
  });
});
