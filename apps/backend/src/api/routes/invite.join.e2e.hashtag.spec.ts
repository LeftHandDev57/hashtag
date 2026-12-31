import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, Server } from 'http';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from '@gitroom/backend/api/routes/auth.controller';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { OauthProvider } from '@gitroom/backend/services/auth/providers/oauth.provider';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import { AuthService as Jwt } from '@gitroom/helpers/auth/auth.service';
import dayjs from 'dayjs';

// haSHtag: an invited person's first LeftHandDev sign-in, through the real
// Nest app (controller, validation, AuthService, OrganizationService, the
// generic OIDC provider). Only the database is in memory and the identity
// provider is a local stand-in.

let profile: Record<string, any>;
const idp: Server = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/token') {
      res.end(JSON.stringify({ access_token: 'access-1' }));
      return;
    }
    if (req.url === '/userinfo') {
      res.end(JSON.stringify(profile));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
});

const db = {
  users: [] as any[],
  orgs: [] as any[],
  members: [] as { userId: string; organizationId: string; role: string; disabled: boolean }[],
  usedInvites: new Set<string>(),
};
let next = 1;
const addOrg = (userId: string, name: string) => {
  const org = { id: `org-${next++}`, name, deletedAt: null as Date | null };
  db.orgs.push(org);
  db.members.push({ userId, organizationId: org.id, role: 'SUPERADMIN', disabled: false });
  return org;
};
const repository = {
  async createProviderUser(body: any) {
    const user = { id: `user-${next++}`, email: body.email, providerName: body.provider, providerId: body.providerId, activated: true };
    db.users.push(user);
    return user;
  },
  async createOrgForUser(userId: string, name: string) {
    return { id: addOrg(userId, name).id };
  },
  async createOrgAndUser(body: any) {
    const user = { id: `user-${next++}`, email: body.email, providerName: body.provider, providerId: body.providerId, activated: true };
    db.users.push(user);
    return { id: addOrg(user.id, body.company).id, users: [{ user }] };
  },
  async addUserToOrg(userId: string, id: string, orgId: string, role: string) {
    if (db.usedInvites.has(id) || db.members.some((m) => m.userId === userId && m.organizationId === orgId)) {
      return false;
    }
    db.usedInvites.add(id);
    const member = { userId, organizationId: orgId, role, disabled: false };
    db.members.push(member);
    return member;
  },
  async getOrgsByUserId(userId: string) {
    return db.orgs
      .filter((o) => !o.deletedAt && db.members.some((m) => m.userId === userId && m.organizationId === o.id))
      .map((o) => ({ ...o, users: db.members.filter((m) => m.userId === userId && m.organizationId === o.id) }));
  },
  async getOrgById(id: string) {
    return db.orgs.find((o) => o.id === id);
  },
};
const orgsOf = (providerId: string) => {
  const user = db.users.find((u) => u.providerId === providerId);
  return user ? db.members.filter((m) => m.userId === user.id).map((m) => db.orgs.find((o) => o.id === m.organizationId)!.name) : [];
};

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthProviderManager,
    OauthProvider,
    OrganizationService,
    { provide: OrganizationRepository, useValue: repository },
    { provide: NotificationService, useValue: { hasEmailProvider: () => false } },
    {
      provide: UsersService,
      useValue: { getUserByProvider: async (id: string): Promise<any> => db.users.find((u) => u.providerId === id) || null },
    },
    { provide: EmailService, useValue: { hasProvider: () => false } },
    { provide: AttributionService, useValue: { lead: async (): Promise<void> => undefined } },
    { provide: TrackService, useValue: {} },
    // billing is off on haSHtag: nothing here may call it
    { provide: PaymentService, useValue: {} },
  ],
})
class TestInviteModule {}

describe('an invited first sign-in through the real Nest app', () => {
  let app: INestApplication;
  let base: string;
  let ownerOrg: string;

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
    delete process.env.DISABLE_REGISTRATION;

    const moduleRef = await Test.createTestingModule({ imports: [TestInviteModule] }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();

    const owner = await repository.createProviderUser({ email: 'owner@example.test', provider: 'GENERIC', providerId: 'owner-sub' });
    ownerOrg = (await repository.createOrgForUser(owner.id, 'LeftHandDev')).id;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((r) => idp.close(r));
  });

  beforeEach(() => {
    profile = { sub: `sub-${next++}`, email: 'Teacher@Example.test', email_verified: true };
  });

  // the invite link's JWT, as Settings > Team makes it
  const inviteCookie = (email: string, id = `inv-${next++}`) =>
    Jwt.signJWT({ email, role: 'USER', orgId: ownerOrg, id, timeLimit: dayjs().add(2, 'day').format('YYYY-MM-DD HH:mm:ss') });

  // the LeftHandDev sign-in up to /exists, with the cookies a browser keeps
  const signIn = async (org?: string) => {
    const link = await fetch(`${base}/auth/oauth/GENERIC`);
    const cookies = link.headers.getSetCookie();
    const value = (name: string) => cookies.map((c) => c.match(new RegExp(`^${name}=([^;]+)`))?.[1]).find(Boolean) || '';
    const state = value('oauth_state');
    const response = await fetch(`${base}/auth/oauth/GENERIC/exists`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: [`oauth_state=${state}`, `oauth_binding=${value('oauth_binding')}`, ...(org ? [`org=${org}`] : [])].join('; '),
      },
      body: JSON.stringify({ code: 'code-1', state }),
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') || '', reload: response.headers.get('reload') };
  };

  const register = (body: Record<string, any>, org?: string) =>
    fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(org ? { cookie: `org=${org}` } : {}) },
      body: JSON.stringify({ provider: 'GENERIC', ...body }),
    });

  it('an invite for the address: "join LeftHandDev", no workspace name, member of that workspace only', async () => {
    const org = inviteCookie('teacher@example.test');
    const first = await signIn(org);
    // upstream answers a new user with Nest's default POST status
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ token: expect.any(String), invite: { status: 'join', workspace: 'LeftHandDev' } });

    const done = await register({ providerToken: first.body.token }, org);
    expect(done.status).toBe(200);
    expect(done.headers.getSetCookie().join('\n')).toMatch(/^auth=/m);
    expect(done.headers.getSetCookie().join('\n')).toContain(`showorg=${ownerOrg}`);
    expect(orgsOf(profile.sub)).toEqual(['LeftHandDev']);

    // the org cookie stays for two days: the next sign-in is a plain one
    const next = await signIn(org);
    expect(next.body).toEqual({ login: true });
    expect(orgsOf(profile.sub)).toEqual(['LeftHandDev']);
  });

  it('an invite for another address: refused, and a workspace name is required', async () => {
    const org = inviteCookie('someone.else@example.test');
    const first = await signIn(org);
    expect(first.body.invite).toEqual({ status: 'refused' });

    const noName = await register({ providerToken: first.body.token }, org);
    expect(noName.status).toBe(400);
    expect(await noName.text()).toBe('Enter a name for your workspace');
    expect(orgsOf(profile.sub)).toEqual([]);

    const done = await register({ providerToken: first.body.token, company: 'Room 12' }, org);
    expect(done.status).toBe(200);
    expect(done.headers.getSetCookie().join('\n')).not.toContain('showorg=');
    expect(orgsOf(profile.sub)).toEqual(['Room 12']);
  });

  it('a provider that does not vouch for the address is refused', async () => {
    profile.email_verified = false;
    const org = inviteCookie('teacher@example.test');
    expect((await signIn(org)).body.invite).toEqual({ status: 'refused' });
  });

  it('an invite used by someone else in the meantime: a workspace of its own', async () => {
    const org = inviteCookie('teacher@example.test', 'inv-taken');
    const first = await signIn(org);
    db.usedInvites.add('inv-taken');
    const done = await register({ providerToken: first.body.token }, org);
    expect(done.status).toBe(200);
    expect(orgsOf(profile.sub)).toEqual(['My workspace']);
  });

  it('a too-short workspace name is still refused by validation', async () => {
    const first = await signIn();
    const response = await register({ providerToken: first.body.token, company: 'ab' });
    expect(response.status).toBe(400);
    expect(orgsOf(profile.sub)).toEqual([]);
  });

  it('an existing user with an invite for another address signs in, is told, and does not join', async () => {
    const first = await signIn();
    await register({ providerToken: first.body.token, company: 'Room 12' });
    const again = await signIn(inviteCookie('someone.else@example.test'));
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ login: true, inviteRefused: true });
    expect(again.cookie).toMatch(/auth=/);
    // no reload: the sign-in page shows the refusal (its Continue enters the app)
    expect(again.reload).toBeNull();
    expect(orgsOf(profile.sub)).toEqual(['Room 12']);
  });

  it('an existing user with an invite for its address joins', async () => {
    const first = await signIn();
    await register({ providerToken: first.body.token, company: 'Room 12' });
    const again = await signIn(inviteCookie('TEACHER@example.test'));
    expect(again.body).toEqual({ login: true });
    expect(again.reload).toBe('true');
    expect(orgsOf(profile.sub)).toEqual(['Room 12', 'LeftHandDev']);
  });
});
