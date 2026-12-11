import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';
// REDIS_URL is unset in the tests: the app's own in-memory client
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { OauthProvider } from '@gitroom/backend/services/auth/providers/oauth.provider';
import { SignInExpired } from '@gitroom/backend/services/auth/providers.interface';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';

const env = {
  POSTIZ_OAUTH_AUTH_URL: 'https://login.example/auth/v1/oidc/authorize',
  POSTIZ_OAUTH_TOKEN_URL: 'https://login.example/auth/v1/oidc/token',
  POSTIZ_OAUTH_USERINFO_URL: 'https://login.example/auth/v1/oidc/userinfo',
  POSTIZ_OAUTH_CLIENT_ID: 'hashtag',
  POSTIZ_OAUTH_CLIENT_SECRET: 'fake-test-client-secret',
  NEXT_PUBLIC_BACKEND_URL: 'https://hashtag.example/api',
};
const keyOf = (binding: string) =>
  `pkce:GENERIC:${createHash('sha256').update(binding).digest('hex')}`;

let tokenRequests: URLSearchParams[];
let tokenAnswer: { ok: boolean; status: number; body: any };
const stubIdentityProvider = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init?: any) => {
      if (String(url) === env.POSTIZ_OAUTH_TOKEN_URL) {
        tokenRequests.push(new URLSearchParams(String(init.body)));
        return {
          ok: tokenAnswer.ok,
          status: tokenAnswer.status,
          json: async () => tokenAnswer.body,
          text: async () => JSON.stringify(tokenAnswer.body),
        };
      }
      return { ok: true, json: async () => ({ sub: 'user-1', email: 'owner@example.test' }) };
    })
  );

describe('generic OIDC: PKCE S256 bound to the browser', () => {
  const provider = new OauthProvider();

  beforeEach(() => {
    Object.assign(process.env, env);
    tokenRequests = [];
    tokenAnswer = { ok: true, status: 200, body: { access_token: 'access-1' } };
    stubIdentityProvider();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the verifier under a hash of the browser's binding, never under the state", async () => {
    const set = vi.spyOn(ioRedis, 'set');
    const url = new URL(await provider.generateLink({ state: 'login-a1', binding: 'bind-a1' }));
    const call = set.mock.calls.find((c) => String(c[0]).startsWith('pkce:'))!;
    expect(call[0]).toBe(keyOf('bind-a1'));
    expect(String(call[0])).not.toContain('login-a1');
    expect(String(call[0])).not.toContain('bind-a1');
    expect(call.slice(2)).toEqual(['EX', 600, 'NX']);
    const { verifier, state } = JSON.parse(String(call[1]));
    expect(state).toBe('login-a1');
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier).digest('base64url')
    );
    expect(url.toString()).not.toContain(verifier);
    expect(url.toString()).not.toContain('bind-a1');
  });

  it('exchanges the code with the binding and the state, once', async () => {
    await provider.generateLink({ state: 'login-b2', binding: 'bind-b2' });
    const { verifier } = JSON.parse((await ioRedis.get(keyOf('bind-b2')))!);
    expect(await provider.getToken('code-1', undefined, 'login-b2', 'bind-b2')).toBe('access-1');
    expect(tokenRequests[0].get('code_verifier')).toBe(verifier);
    await expect(provider.getToken('code-2', undefined, 'login-b2', 'bind-b2')).rejects.toBeInstanceOf(SignInExpired);
    expect(tokenRequests).toHaveLength(1);
  });

  it('the state alone (from the redirect URL) is not enough', async () => {
    await provider.generateLink({ state: 'login-c3', binding: 'bind-c3' });
    for (const binding of [undefined, '', 'login-c3', 'bind-other']) {
      await expect(provider.getToken('code-1', undefined, 'login-c3', binding)).rejects.toBeInstanceOf(SignInExpired);
    }
    expect(tokenRequests).toHaveLength(0);
    // and the attempts did not burn the real sign-in
    expect(await provider.getToken('code-1', undefined, 'login-c3', 'bind-c3')).toBe('access-1');
  });

  it("the binding with another sign-in's state is refused", async () => {
    await provider.generateLink({ state: 'login-d4', binding: 'bind-d4' });
    await expect(provider.getToken('code-1', undefined, 'login-other', 'bind-d4')).rejects.toBeInstanceOf(SignInExpired);
    expect(tokenRequests).toHaveLength(0);
  });

  it('never starts without a state and a binding, nor reuses a binding', async () => {
    await expect(provider.generateLink({ state: 'login-e5' })).rejects.toThrow('Missing state');
    await expect(provider.generateLink({ binding: 'bind-e5' })).rejects.toThrow('Missing state');
    await provider.generateLink({ state: 'login-e5', binding: 'bind-e5' });
    await expect(provider.generateLink({ state: 'login-e6', binding: 'bind-e5' })).rejects.toBeInstanceOf(SignInExpired);
  });

  it("a refused code is a 400 'sign_in_expired' and the provider's text is never logged", async () => {
    await provider.generateLink({ state: 'login-f6', binding: 'bind-f6' });
    tokenAnswer = {
      ok: false,
      status: 400,
      body: { error: 'invalid_grant', error_description: 'PROVIDER-SECRET-DETAIL user@example.test' },
    };
    const logged: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...a: any[]) => logged.push(a.join(' ')));
    }
    const refused = provider.getToken('code-1', undefined, 'login-f6', 'bind-f6');
    await expect(refused).rejects.toBeInstanceOf(SignInExpired);
    await expect(refused).rejects.toMatchObject({ status: 400, response: { code: 'sign_in_expired' } });
    expect(logged.join('\n')).toContain('400 invalid_grant');
    expect(logged.join('\n')).not.toContain('PROVIDER-SECRET-DETAIL');
    expect(logged.join('\n')).not.toContain('user@example.test');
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
    // the user already has a workspace
    { ensureWorkspace: async () => false } as any,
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
    tokenAnswer = { ok: true, status: 200, body: { access_token: 'access-1' } };
    other.getToken.mockClear();
    stubIdentityProvider();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MOBILE_APP_SCHEME;
    delete process.env.NOT_SECURED;
    process.env.NEXT_PUBLIC_BACKEND_URL = env.NEXT_PUBLIC_BACKEND_URL;
  });

  it('GENERIC: a redirect_uri in the body never skips the state cookie', async () => {
    await generic.generateLink({ state: 'login-g7', binding: 'bind-g7' });
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    await expect(
      service.checkExists('GENERIC', 'code', mobileCallback, 'login-g7', undefined, 'bind-g7')
    ).rejects.toBeInstanceOf(SignInExpired);
    expect(tokenRequests).toHaveLength(0);
  });

  it('GENERIC: NOT_SECURED does not skip it either', async () => {
    process.env.NOT_SECURED = 'true';
    await generic.generateLink({ state: 'login-h8', binding: 'bind-h8' });
    await expect(
      service.checkExists('GENERIC', 'code', undefined, 'login-h8', 'login-other', 'bind-h8')
    ).rejects.toBeInstanceOf(SignInExpired);
  });

  it('GENERIC: the state cookie without the binding cookie is refused', async () => {
    await generic.generateLink({ state: 'login-i9', binding: 'bind-i9' });
    await expect(
      service.checkExists('GENERIC', 'code', undefined, 'login-i9', 'login-i9', undefined)
    ).rejects.toBeInstanceOf(SignInExpired);
    expect(tokenRequests).toHaveLength(0);
  });

  it('GENERIC: with both cookies the sign-in goes through', async () => {
    await generic.generateLink({ state: 'login-j0', binding: 'bind-j0' });
    const result: any = await service.checkExists('GENERIC', 'code', undefined, 'login-j0', 'login-j0', 'bind-j0');
    expect(result.jwt).toBeTruthy();
    expect(tokenRequests[0].get('code_verifier')).toBeTruthy();
  });

  it('other providers: no mobile path without MOBILE_APP_SCHEME', async () => {
    await expect(
      service.checkExists('GOOGLE', 'code', mobileCallback, 's', undefined)
    ).rejects.toBeInstanceOf(SignInExpired);
    expect(other.getToken).not.toHaveBeenCalled();
  });

  it("other providers: the mobile path takes only the install's exact mobile callback", async () => {
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    for (const uri of ['https://evil.example/cb', mobileCallback + '?x=1', 'postiz://auth/callback']) {
      await expect(service.checkExists('GOOGLE', 'code', uri, 's', undefined)).rejects.toBeInstanceOf(SignInExpired);
    }
    expect(other.getToken).not.toHaveBeenCalled();
    const result: any = await service.checkExists('GOOGLE', 'code', mobileCallback, 's', undefined);
    expect(result.jwt).toBeTruthy();
    expect(other.getToken).toHaveBeenCalledWith('code', mobileCallback, 's', undefined);
  });

  it('other providers: no mobile path without a valid https backend URL', async () => {
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    for (const [backend, uri] of [
      [undefined, 'undefined/auth/oauth-mobile-callback'],
      ['', '/auth/oauth-mobile-callback'],
      ['http://hashtag.example/api', 'http://hashtag.example/api/auth/oauth-mobile-callback'],
      ['not a url', 'not a url/auth/oauth-mobile-callback'],
    ] as const) {
      if (backend === undefined) delete process.env.NEXT_PUBLIC_BACKEND_URL;
      else process.env.NEXT_PUBLIC_BACKEND_URL = backend;
      await expect(service.checkExists('GOOGLE', 'code', uri, 's', undefined)).rejects.toBeInstanceOf(SignInExpired);
    }
    expect(other.getToken).not.toHaveBeenCalled();
    // a trailing slash on the backend URL is fine
    process.env.NEXT_PUBLIC_BACKEND_URL = 'https://hashtag.example/api/';
    const result: any = await service.checkExists('GOOGLE', 'code', mobileCallback, 's', undefined);
    expect(result.jwt).toBeTruthy();
  });

  it('other providers: the web flow still needs the cookie', async () => {
    await expect(service.checkExists('GOOGLE', 'code', undefined, 's', 'other')).rejects.toBeInstanceOf(SignInExpired);
    const result: any = await service.checkExists('GOOGLE', 'code', undefined, 's', 's');
    expect(result.jwt).toBeTruthy();
    expect(other.getToken).toHaveBeenCalledWith('code', undefined, 's', undefined);
  });
});
