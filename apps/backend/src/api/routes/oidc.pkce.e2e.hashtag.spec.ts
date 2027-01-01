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
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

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
    { provide: OrganizationService, useValue: { ensureWorkspace: async () => false } },
    { provide: EmailService, useValue: { hasProvider: () => false } },
    { provide: AttributionService, useValue: {} },
    { provide: TrackService, useValue: {} },
    // billing is off on haSHtag: nothing here may call it
    { provide: PaymentService, useValue: {} },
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

  // GET /auth/oauth/GENERIC: the link and the cookies the browser keeps
  const start = async (sent: Record<string, string> = {}) => {
    const response = await fetch(`${base}/auth/oauth/GENERIC`, {
      headers: { cookie: Object.entries(sent).map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    const link = await response.text();
    const cookies = response.headers.getSetCookie();
    const value = (name: string) =>
      cookies.map((c) => c.match(new RegExp(`^${name}=([^;]+)`))?.[1]).find(Boolean) || '';
    const binding = cookies.find((c) => c.startsWith('oauth_binding=')) || '';
    return { status: response.status, link, state: value('oauth_state'), binding: value('oauth_binding'), bindingCookie: binding };
  };

  const exists = (body: any, cookies: Record<string, string> = {}) =>
    fetch(`${base}/auth/oauth/GENERIC/exists`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: Object.entries(cookies)
          .filter(([, v]) => v)
          .map(([k, v]) => `${k}=${v}`)
          .join('; '),
      },
      body: JSON.stringify(body),
    });

  it('the authorize link carries an S256 challenge; the binding stays in an httpOnly Lax cookie', async () => {
    const { link, state, binding, bindingCookie } = await start();
    const url = new URL(link);
    expect(url.searchParams.get('client_id')).toBe('hashtag');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')).toBe(state);
    expect(binding.length).toBeGreaterThanOrEqual(32);
    expect(link).not.toContain(binding);
    expect(bindingCookie).toMatch(/HttpOnly/i);
    expect(bindingCookie).toMatch(/SameSite=Lax/i);
    expect(bindingCookie).toMatch(/Secure/i);
  });

  it('the browser that started it signs the owner in', async () => {
    const { link, state, binding } = await start();
    const { code } = authorize(link);
    const response = await exists({ code, state }, { oauth_state: state, oauth_binding: binding });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie') || '').toMatch(/auth=/);
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0].get('code_verifier')).toBeTruthy();
  });

  it('a stolen redirect URL (code and state, forged oauth_state cookie) gets nothing', async () => {
    const victim = await start();
    const { code, state } = authorize(victim.link);
    for (const forged of ['', 'x'.repeat(32), victim.state]) {
      const response = await exists({ code, state }, { oauth_state: state, oauth_binding: forged });
      expect(response.status).toBe(400);
      expect(response.headers.get('set-cookie') || '').not.toMatch(/auth=/);
    }
    expect(tokenCalls).toHaveLength(0);
    // the attempts did not burn the victim's sign-in
    const own = await exists({ code, state }, { oauth_state: state, oauth_binding: victim.binding });
    expect(own.status).toBe(200);
  });

  it("an attacker's own binding with the victim's code and state gets nothing", async () => {
    const victim = await start();
    const attacker = await start();
    const { code, state } = authorize(victim.link);
    const response = await exists({ code, state }, { oauth_state: state, oauth_binding: attacker.binding });
    expect(response.status).toBe(400);
    expect(tokenCalls).toHaveLength(0);
  });

  it("a failed sign-in is a 400 with code 'sign_in_expired', never a 500", async () => {
    const { link, state, binding } = await start();
    const first = authorize(link);
    expect((await exists(first, { oauth_state: state, oauth_binding: binding })).status).toBe(200);
    // replayed, without cookies, and with a code the identity provider refuses
    const replay = await exists(authorize(link), { oauth_state: state, oauth_binding: binding });
    const noCookie = await exists(first);
    const fresh = await start();
    const refused = await exists(
      { code: 'code-never-issued', state: fresh.state },
      { oauth_state: fresh.state, oauth_binding: fresh.binding }
    );
    for (const response of [replay, noCookie, refused]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'sign_in_expired', message: 'Sign-in expired, try again' });
    }
  });

  it('a redirect_uri in the body (the mobile path) does not skip the cookies', async () => {
    const { link } = await start();
    const { code, state } = authorize(link);
    process.env.MOBILE_APP_SCHEME = 'postiz://auth/callback';
    const response = await exists({
      code,
      state,
      redirect_uri: 'https://hashtag.example/api/auth/oauth-mobile-callback',
    });
    delete process.env.MOBILE_APP_SCHEME;
    expect(response.status).toBe(400);
    expect(tokenCalls).toHaveLength(0);
  });

  it('a code from a sign-in started elsewhere fails at the identity provider', async () => {
    const { state, binding } = await start();
    issued.set('code-foreign', { challenge: 'A'.repeat(43), method: 'S256' });
    const response = await exists({ code: 'code-foreign', state }, { oauth_state: state, oauth_binding: binding });
    expect(response.status).toBe(400);
    expect(tokenCalls).toHaveLength(1);
  });

  // last: it uses up this address's allowance
  it('a second sign-in gets its own state, and an older tab cannot use it up', async () => {
    const older = await start();
    const newer = await start({ oauth_state: older.state });
    expect(newer.state).not.toBe(older.state);
    // the browser now holds the newer sign-in's cookies, in both tabs
    const cookies = { oauth_state: newer.state, oauth_binding: newer.binding };

    expect((await exists(authorize(older.link), cookies)).status).toBe(400);
    expect(tokenCalls).toHaveLength(0);
    expect((await exists(authorize(newer.link), cookies)).status).toBe(200);
  });

  it('the sign-in link is rate limited per address', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) {
      statuses.push((await start()).status);
    }
    expect(statuses).toContain(429);
    // 30 per 10 minutes in all, this file's earlier sign-ins included
    expect(statuses.filter((s) => s === 200).length).toBeLessThan(30);
  });
});
