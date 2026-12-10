import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, Server } from 'http';
import { createHash } from 'crypto';
import { INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { OauthProvider } from '@gitroom/backend/services/auth/providers/oauth.provider';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';

// A stand-in for the identity provider (Rauthy): it answers the token request
// only for a code it issued and a code_verifier whose S256 hash is the
// challenge that came with the authorize request, like a client with S256 on.
const issued = new Map<string, { challenge: string; method: string }>();
let tokenCalls: URLSearchParams[] = [];
const idp: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/token') {
      const form = new URLSearchParams(body);
      tokenCalls.push(form);
      const grant = issued.get(form.get('code') || '');
      issued.delete(form.get('code') || '');
      const verifier = form.get('code_verifier') || '';
      const ok =
        grant &&
        grant.method === 'S256' &&
        form.get('client_secret') === 'fake-test-client-secret' &&
        createHash('sha256').update(verifier).digest('base64url') === grant.challenge;
      res.statusCode = ok ? 200 : 400;
      res.end(JSON.stringify(ok ? { access_token: 'access-1' } : { error: 'invalid_grant' }));
      return;
    }
    if (req.url === '/userinfo') {
      res.end(JSON.stringify({ sub: 'owner-sub', email: 'owner@example.test' }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
});

// The identity provider "signs the person in" and redirects with a code
const authorize = (link: string) => {
  const url = new URL(link);
  const code = `code-${issued.size + tokenCalls.length + 1}-${Math.random()}`;
  issued.set(code, {
    challenge: url.searchParams.get('code_challenge') || '',
    method: url.searchParams.get('code_challenge_method') || 'plain',
  });
  return { code, state: url.searchParams.get('state') || '' };
};

@Module({
  // some auth routes are rate limited (ThrottlerRealIpGuard)
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthProviderManager,
    OauthProvider,
    {
      provide: UsersService,
      useValue: {
        // the owner already has an account: a sign-in gives a session
        getUserByProvider: async (id: string) =>
          id === 'owner-sub' ? { id: 'u1', email: 'owner@example.test', password: '' } : null,
      },
    },
    { provide: OrganizationService, useValue: {} },
    { provide: EmailService, useValue: { hasProvider: () => false } },
    { provide: AttributionService, useValue: {} },
    { provide: TrackService, useValue: {} },
  ],
})
class TestAuthModule {}

describe('LeftHandDev sign-in through the real Nest app (PKCE S256, state cookie)', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    await new Promise<void>((r) => idp.listen(0, '127.0.0.1', () => r()));
    const { port } = idp.address() as any;
    Object.assign(process.env, {
      POSTIZ_GENERIC_OAUTH: 'true',
      POSTIZ_OAUTH_AUTH_URL: `http://127.0.0.1:${port}/authorize`,
      POSTIZ_OAUTH_TOKEN_URL: `http://127.0.0.1:${port}/token`,
      POSTIZ_OAUTH_USERINFO_URL: `http://127.0.0.1:${port}/userinfo`,
      POSTIZ_OAUTH_CLIENT_ID: 'hashtag',
      POSTIZ_OAUTH_CLIENT_SECRET: 'fake-test-client-secret',
      NEXT_PUBLIC_BACKEND_URL: 'https://hashtag.example/api',
    });
    delete process.env.NOT_SECURED;
    delete process.env.MOBILE_APP_SCHEME;

    const moduleRef = await Test.createTestingModule({ imports: [TestAuthModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((r) => idp.close(r));
  });

  beforeEach(() => {
    tokenCalls = [];
  });

  // GET /auth/oauth/GENERIC: the link and the state cookie the browser keeps
  const start = async () => {
    const response = await fetch(`${base}/auth/oauth/GENERIC`);
    const link = await response.text();
    const cookie = (response.headers.get('set-cookie') || '').match(/oauth_state=([^;]+)/)?.[1] || '';
    return { link, cookie };
  };

  const exists = (body: any, cookie?: string) =>
    fetch(`${base}/auth/oauth/GENERIC/exists`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie: `oauth_state=${cookie}` } : {}),
      },
      body: JSON.stringify(body),
    });

  it('the authorize link carries an S256 challenge, never the verifier', async () => {
    const { link, cookie } = await start();
    const url = new URL(link);
    expect(url.searchParams.get('client_id')).toBe('hashtag');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')).toBe(cookie);
  });

  it('signs the owner in with the code, the state and its cookie', async () => {
    const { link, cookie } = await start();
    const { code, state } = authorize(link);
    const response = await exists({ code, state }, cookie);
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie') || '').toMatch(/auth=/);
    // the identity provider got the verifier and accepted it
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].get('code_verifier')).toBeTruthy();
  });

  it('a state is used once: the same sign-in can not be replayed', async () => {
    const { link, cookie } = await start();
    const first = authorize(link);
    expect((await exists(first, cookie)).status).toBe(200);
    const second = authorize(link); // same challenge, a new code
    const replay = await exists(second, cookie);
    expect(replay.status).not.toBe(200);
    expect(tokenCalls).toHaveLength(1);
  });

  it('without the state cookie (login CSRF) the code is never exchanged', async () => {
    const { link } = await start();
    const { code, state } = authorize(link);
    expect((await exists({ code, state })).status).not.toBe(200);
    expect((await exists({ code, state }, 'login-someone-else')).status).not.toBe(200);
    expect(tokenCalls).toHaveLength(0);
  });

  it('a redirect_uri in the body (the mobile path) does not skip the cookie', async () => {
    const { link } = await start();
    const { code, state } = authorize(link);
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    const response = await exists({
      code,
      state,
      redirect_uri: 'https://hashtag.example/api/auth/oauth-mobile-callback',
    });
    delete process.env.MOBILE_APP_SCHEME;
    expect(response.status).not.toBe(200);
    expect(tokenCalls).toHaveLength(0);
  });

  it('a code from a sign-in started elsewhere fails at the identity provider', async () => {
    // our state and cookie, but a code issued for someone else's challenge
    const { cookie } = await start();
    const foreign = `code-foreign`;
    issued.set(foreign, { challenge: 'A'.repeat(43), method: 'S256' });
    const response = await exists({ code: foreign, state: cookie }, cookie);
    expect(response.status).not.toBe(200);
    expect(tokenCalls).toHaveLength(1);
  });
});
