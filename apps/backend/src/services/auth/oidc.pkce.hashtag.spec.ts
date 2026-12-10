import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';
// REDIS_URL is unset in the tests: the app's own in-memory client
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { OauthProvider } from '@gitroom/backend/services/auth/providers/oauth.provider';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';

const env = {
  POSTIZ_OAUTH_AUTH_URL: 'https://login.example/auth/v1/oidc/authorize',
  POSTIZ_OAUTH_TOKEN_URL: 'https://login.example/auth/v1/oidc/token',
  POSTIZ_OAUTH_USERINFO_URL: 'https://login.example/auth/v1/oidc/userinfo',
  POSTIZ_OAUTH_CLIENT_ID: 'hashtag',
  POSTIZ_OAUTH_CLIENT_SECRET: 'fake-test-client-secret',
  NEXT_PUBLIC_BACKEND_URL: 'https://hashtag.example/api',
};

let tokenRequests: URLSearchParams[];
const stubIdentityProvider = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init?: any) => {
      if (String(url) === env.POSTIZ_OAUTH_TOKEN_URL) {
        tokenRequests.push(new URLSearchParams(String(init.body)));
        return { ok: true, json: async () => ({ access_token: 'access-1' }) };
      }
      return { ok: true, json: async () => ({ sub: 'user-1', email: 'owner@example.test' }) };
    })
  );

describe('generic OIDC: PKCE S256', () => {
  const provider = new OauthProvider();

  beforeEach(() => {
    Object.assign(process.env, env);
    tokenRequests = [];
    stubIdentityProvider();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends an S256 challenge of a verifier kept under the state, for 10 minutes', async () => {
    const set = vi.spyOn(ioRedis, 'set');
    const url = new URL(await provider.generateLink({ state: 'login-a1' }));
    const call = set.mock.calls.find((c) => c[0] === 'pkce:GENERIC:login-a1')!;
    set.mockRestore();
    const verifier = String(call[1]);
    expect(call.slice(2)).toEqual(['EX', 600, 'NX']);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier).digest('base64url')
    );
    expect(url.searchParams.get('state')).toBe('login-a1');
    expect(url.toString()).not.toContain(verifier);
  });

  it('exchanges the code with the verifier of that state, once', async () => {
    await provider.generateLink({ state: 'login-b2' });
    const verifier = await ioRedis.get('pkce:GENERIC:login-b2');
    expect(await provider.getToken('code-1', undefined, 'login-b2')).toBe('access-1');
    expect(tokenRequests[0].get('code_verifier')).toBe(verifier);
    expect(tokenRequests[0].get('redirect_uri')).toBe('https://hashtag.example/settings');
    // the verifier is gone: the same state can't exchange another code
    await expect(provider.getToken('code-2', undefined, 'login-b2')).rejects.toThrow('Invalid state');
    expect(tokenRequests).toHaveLength(1);
  });

  it('refuses a code without a state, or with a state it never issued', async () => {
    await expect(provider.getToken('code-1')).rejects.toThrow('Invalid state');
    await expect(provider.getToken('code-1', undefined, 'login-unknown')).rejects.toThrow('Invalid state');
    expect(tokenRequests).toHaveLength(0);
  });

  it('never starts a sign-in without a state, nor reuses a state', async () => {
    await expect(provider.generateLink({})).rejects.toThrow('Missing state');
    await provider.generateLink({ state: 'login-c3' });
    await expect(provider.generateLink({ state: 'login-c3' })).rejects.toThrow('Invalid state');
  });
});

describe('the state check of a provider sign-in', () => {
  const users = { getUserByProvider: async () => ({ id: 'u1', email: 'owner@example.test', password: '' }) };
  const generic = new OauthProvider();
  // a provider of the other kind (Google, Apple, ...) that has a mobile path
  const other = {
    generateLink: () => 'x',
    getToken: vi.fn(async () => 'other-token'),
    getUser: async () => ({ id: 'u1', email: 'owner@example.test' }),
  };
  const service = new AuthService(
    users as any,
    {} as any,
    {} as any,
    { getProvider: (p: string) => (p === 'GENERIC' ? generic : other) } as any,
    {} as any,
    {} as any
  );
  const mobileCallback = 'https://hashtag.example/api/auth/oauth-mobile-callback';

  beforeEach(() => {
    Object.assign(process.env, env);
    delete process.env.MOBILE_APP_SCHEME;
    delete process.env.NOT_SECURED;
    tokenRequests = [];
    other.getToken.mockClear();
    stubIdentityProvider();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MOBILE_APP_SCHEME;
    delete process.env.NOT_SECURED;
  });

  it('GENERIC: a redirect_uri in the body never skips the state cookie', async () => {
    await generic.generateLink({ state: 'login-d4' });
    await expect(
      service.checkExists('GENERIC', 'code', mobileCallback, 'login-d4', undefined)
    ).rejects.toThrow('Invalid state');
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    await expect(
      service.checkExists('GENERIC', 'code', mobileCallback, 'login-d4', undefined)
    ).rejects.toThrow('Invalid state');
    expect(tokenRequests).toHaveLength(0);
  });

  it('GENERIC: NOT_SECURED does not skip it either', async () => {
    process.env.NOT_SECURED = 'true';
    await generic.generateLink({ state: 'login-e5' });
    await expect(
      service.checkExists('GENERIC', 'code', undefined, 'login-e5', 'login-other')
    ).rejects.toThrow('Invalid state');
  });

  it('GENERIC: with the matching cookie the sign-in goes through', async () => {
    await generic.generateLink({ state: 'login-f6' });
    const result: any = await service.checkExists('GENERIC', 'code', undefined, 'login-f6', 'login-f6');
    expect(result.jwt).toBeTruthy();
    expect(tokenRequests[0].get('code_verifier')).toBeTruthy();
  });

  it('other providers: no mobile path without MOBILE_APP_SCHEME', async () => {
    await expect(
      service.checkExists('GOOGLE', 'code', mobileCallback, 's', undefined)
    ).rejects.toThrow('Invalid state');
    expect(other.getToken).not.toHaveBeenCalled();
  });

  it("other providers: the mobile path takes only the install's exact mobile callback", async () => {
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    for (const uri of ['https://evil.example/cb', mobileCallback + '?x=1', 'postiz://auth/callback']) {
      await expect(service.checkExists('GOOGLE', 'code', uri, 's', undefined)).rejects.toThrow('Invalid state');
    }
    expect(other.getToken).not.toHaveBeenCalled();
    const result: any = await service.checkExists('GOOGLE', 'code', mobileCallback, 's', undefined);
    expect(result.jwt).toBeTruthy();
    expect(other.getToken).toHaveBeenCalledWith('code', mobileCallback, 's');
  });

  it('other providers: the web flow still needs the cookie', async () => {
    await expect(service.checkExists('GOOGLE', 'code', undefined, 's', 'other')).rejects.toThrow('Invalid state');
    const result: any = await service.checkExists('GOOGLE', 'code', undefined, 's', 's');
    expect(result.jwt).toBeTruthy();
    expect(other.getToken).toHaveBeenCalledWith('code', undefined, 's');
  });
});
