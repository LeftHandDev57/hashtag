import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OauthProvider } from '@gitroom/backend/services/auth/providers/oauth.provider';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';

// haSHtag: an invited first sign-in joins the inviting workspace only, an
// invite joins nobody but the address it was sent to, and nobody is left
// without a workspace. The real OrganizationService and AuthService run on an
// in-memory repository that keeps upstream's addUserToOrg rules (single-use
// invite id, no double membership).

type Member = { userId: string; organizationId: string; role: string; disabled: boolean };

const fakeRepository = () => {
  const db = {
    users: [] as any[],
    orgs: [] as any[],
    members: [] as Member[],
    usedInvites: new Set<string>(),
  };
  let next = 1;
  const addOrg = (userId: string, name: string) => {
    const org = { id: `org-${next++}`, name, deletedAt: null as Date | null };
    db.orgs.push(org);
    db.members.push({ userId, organizationId: org.id, role: 'SUPERADMIN', disabled: false });
    return org;
  };
  const repo = {
    db,
    async createProviderUser(body: any, ip: string, agent: string) {
      const user = { id: `user-${next++}`, email: body.email, providerName: body.provider, providerId: body.providerId, ip, agent, activated: true };
      db.users.push(user);
      return user;
    },
    async createOrgForUser(userId: string, name: string) {
      return { id: addOrg(userId, name).id };
    },
    async createOrgAndUser(body: any) {
      const user = { id: `user-${next++}`, email: body.email, providerName: body.provider, providerId: body.providerId, activated: true };
      db.users.push(user);
      const org = addOrg(user.id, body.company);
      return { id: org.id, users: [{ user }] };
    },
    async addUserToOrg(userId: string, id: string, orgId: string, role: string) {
      if (db.usedInvites.has(id)) return false;
      if (db.members.some((m) => m.userId === userId && m.organizationId === orgId)) return false;
      db.usedInvites.add(id);
      const member = { userId, organizationId: orgId, role, disabled: false };
      db.members.push(member);
      return member;
    },
    async getOrgsByUserId(userId: string) {
      return db.orgs
        .filter((o) => !o.deletedAt && db.members.some((m) => m.userId === userId && m.organizationId === o.id))
        .map((o) => ({
          ...o,
          users: db.members
            .filter((m) => m.userId === userId && m.organizationId === o.id)
            .map((m) => ({ disabled: m.disabled, role: m.role })),
        }));
    },
    async getOrgById(id: string) {
      return db.orgs.find((o) => o.id === id);
    },
    async getCount() {
      return db.orgs.length;
    },
  };
  return repo;
};

const orgsOf = (repo: ReturnType<typeof fakeRepository>, userId: string) =>
  repo.db.members.filter((m) => m.userId === userId).map((m) => repo.db.orgs.find((o) => o.id === m.organizationId)!.name);

describe('invites: who may join, and nobody without a workspace', () => {
  let repo: ReturnType<typeof fakeRepository>;
  let orgs: OrganizationService;
  let auth: AuthService;
  let profile: { id: string; email: string; emailVerified?: boolean };
  let inviting: { id: string };
  const invite = (email: string | undefined, id = 'inv-1') => ({ id, orgId: inviting.id, role: 'USER' as const, email });
  const provider = {
    getToken: async () => 'provider-access-token',
    getUser: async () => profile,
  };
  const signIn = (addToOrg?: any) =>
    auth.checkExists('GITHUB', 'code', undefined, 'state-1', 'state-1', undefined, addToOrg);
  const register = (token: string, company: string | undefined, addToOrg?: any) =>
    auth.routeAuth('GITHUB' as any, { provider: 'GITHUB', providerToken: token, company, email: '', password: '' } as any, '203.0.113.9', 'agent', addToOrg);

  beforeEach(async () => {
    delete process.env.DISABLE_REGISTRATION;
    repo = fakeRepository();
    orgs = new OrganizationService(repo as any, { hasEmailProvider: () => false } as any);
    const users = {
      getUserByProvider: async (providerId: string): Promise<any> => repo.db.users.find((u) => u.providerId === providerId) || null,
    };
    auth = new AuthService(
      users as any,
      orgs,
      {} as any,
      { getProvider: () => provider } as any,
      { lead: async (): Promise<void> => undefined } as any,
      {} as any
    );
    // the owner and their workspace
    const owner = await repo.createProviderUser({ email: 'owner@example.test', provider: 'GITHUB', providerId: 'p-owner' }, '', '');
    inviting = await repo.createOrgForUser(owner.id, 'LeftHandDev');
    profile = { id: 'p-new', email: 'Teacher@Example.test' };
  });

  describe('inviteMatches', () => {
    it('compares the address case-insensitively and trimmed', () => {
      expect(OrganizationService.inviteMatches('Teacher@Example.test', { email: ' teacher@example.TEST ' })).toBe(true);
    });
    it('never matches another address, an invite without one, or an unverified address', () => {
      expect(OrganizationService.inviteMatches('other@example.test', { email: 'teacher@example.test' })).toBe(false);
      expect(OrganizationService.inviteMatches('teacher@example.test', { email: '' })).toBe(false);
      expect(OrganizationService.inviteMatches('teacher@example.test', {})).toBe(false);
      expect(OrganizationService.inviteMatches('', { email: '' })).toBe(false);
      expect(OrganizationService.inviteMatches(undefined, { email: 'teacher@example.test' })).toBe(false);
      expect(OrganizationService.inviteMatches('teacher@example.test', { email: 'teacher@example.test' }, false)).toBe(false);
    });
  });

  describe('a first sign-in', () => {
    it('with an invite for its own address: told which workspace it joins, then a member of it only', async () => {
      const first = await signIn(invite('teacher@example.test'));
      expect(first).toEqual({ token: expect.any(String), invite: { status: 'join', workspace: 'LeftHandDev' } });
      expect(repo.db.users).toHaveLength(1);

      const { addedOrg, jwt } = await register(first.token!, undefined, invite('teacher@example.test'));
      expect(jwt).toBeTruthy();
      expect(addedOrg).toMatchObject({ organizationId: inviting.id, role: 'USER' });
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(user.email).toBe('Teacher@Example.test');
      expect(orgsOf(repo, user.id)).toEqual(['LeftHandDev']);
      expect(repo.db.orgs).toHaveLength(1);
    });

    it('with an invite for another address: refused up front, and it needs its own workspace name', async () => {
      const first = await signIn(invite('someone.else@example.test'));
      expect(first.invite).toEqual({ status: 'refused' });

      await expect(register(first.token!, undefined, invite('someone.else@example.test'))).rejects.toMatchObject({ status: 400 });
      expect(repo.db.users).toHaveLength(1);

      const { addedOrg } = await register(first.token!, 'Room 12', invite('someone.else@example.test'));
      expect(addedOrg).toBe(false);
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(orgsOf(repo, user.id)).toEqual(['Room 12']);
      expect(repo.db.usedInvites.size).toBe(0);
    });

    it('with an unverified address is refused even when it matches', async () => {
      profile = { ...profile, emailVerified: false };
      const first = await signIn(invite('teacher@example.test'));
      expect(first.invite).toEqual({ status: 'refused' });
      const { addedOrg } = await register(first.token!, 'Room 12', invite('teacher@example.test'));
      expect(addedOrg).toBe(false);
      expect(repo.db.usedInvites.size).toBe(0);
    });

    it('with an invite that was already used falls back to a workspace of its own', async () => {
      repo.db.usedInvites.add('inv-1');
      const first = await signIn(invite('teacher@example.test'));
      const { addedOrg, jwt } = await register(first.token!, undefined, invite('teacher@example.test'));
      expect(jwt).toBeTruthy();
      expect(addedOrg).toBe(false);
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(orgsOf(repo, user.id)).toEqual(['My workspace']);
      expect(orgsOf(repo, user.id)).not.toContain('LeftHandDev');
    });

    it('whose invite was used in the meantime keeps the name it typed', async () => {
      const first = await signIn(invite('teacher@example.test'));
      repo.db.usedInvites.add('inv-1');
      await register(first.token!, 'Room 12', invite('teacher@example.test'));
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(orgsOf(repo, user.id)).toEqual(['Room 12']);
    });

    it('with an expired invite (no org cookie left) needs its own workspace name', async () => {
      const first = await signIn(false);
      expect(first).toEqual({ token: expect.any(String) });
      await expect(register(first.token!, '  ', false)).rejects.toMatchObject({ status: 400 });
      await register(first.token!, 'Room 12', false);
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(orgsOf(repo, user.id)).toEqual(['Room 12']);
    });

    it('with an invite to a workspace deleted since: plain sign-up, a workspace of its own', async () => {
      repo.db.orgs.find((o) => o.id === inviting.id)!.deletedAt = new Date();
      const first = await signIn(invite('teacher@example.test'));
      expect(first).toEqual({ token: expect.any(String) });
      await register(first.token!, 'Room 12', invite('teacher@example.test'));
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(orgsOf(repo, user.id)).toEqual(['Room 12']);
      expect(repo.db.usedInvites.size).toBe(0);
    });

    it('whose invited workspace was deleted after the join screen still gets a workspace', async () => {
      const first = await signIn(invite('teacher@example.test'));
      expect(first.invite).toEqual({ status: 'join', workspace: 'LeftHandDev' });
      repo.db.orgs.find((o) => o.id === inviting.id)!.deletedAt = new Date();
      await register(first.token!, undefined, invite('teacher@example.test'));
      const user = repo.db.users.find((u) => u.providerId === 'p-new');
      expect(orgsOf(repo, user.id)).toEqual(['My workspace']);
    });

    it('without an invite works as before', async () => {
      const first = await signIn();
      expect(first).toEqual({ token: expect.any(String) });
      const { addedOrg } = await register(first.token!, 'Room 12');
      expect(addedOrg).toBe(false);
      expect(repo.db.orgs.map((o) => o.name)).toEqual(['LeftHandDev', 'Room 12']);
    });
  });

  describe('an existing user signing in', () => {
    let userId: string;
    beforeEach(async () => {
      const user = await repo.createProviderUser({ email: 'teacher@example.test', provider: 'GITHUB', providerId: 'p-new' }, '', '');
      userId = user.id;
      await repo.createOrgForUser(userId, 'Room 12');
    });

    it('joins with an invite for its address', async () => {
      const result = await signIn(invite('TEACHER@example.test'));
      expect(result.jwt).toBeTruthy();
      expect(result.addedOrg).toMatchObject({ organizationId: inviting.id });
      expect(result.inviteRefused).toBeUndefined();
      expect(orgsOf(repo, userId)).toEqual(['Room 12', 'LeftHandDev']);
    });

    it('signing in again with the same invite cookie (already joined) is not told "another address"', async () => {
      expect((await signIn(invite('teacher@example.test'))).addedOrg).toBeTruthy();
      const again = await signIn(invite('teacher@example.test'));
      expect(again.addedOrg).toBe(false);
      expect(again.inviteRefused).toBeUndefined();
      expect(orgsOf(repo, userId)).toEqual(['Room 12', 'LeftHandDev']);
    });

    it('an invite to a deleted workspace joins nothing and is no "another address" news', async () => {
      repo.db.orgs.find((o) => o.id === inviting.id)!.deletedAt = new Date();
      const result = await signIn(invite('teacher@example.test'));
      expect(result.addedOrg).toBe(false);
      expect(result.inviteRefused).toBeUndefined();
      expect(orgsOf(repo, userId)).toEqual(['Room 12']);
    });

    it('is told when the invite was for another address, and does not join', async () => {
      const result = await signIn(invite('someone.else@example.test'));
      expect(result.jwt).toBeTruthy();
      expect(result.addedOrg).toBe(false);
      expect(result.inviteRefused).toBe(true);
      expect(orgsOf(repo, userId)).toEqual(['Room 12']);
      expect(repo.db.usedInvites.size).toBe(0);
    });

    it('with no usable workspace left gets one, and only then', async () => {
      repo.db.members.find((m) => m.userId === userId)!.disabled = true;
      await signIn();
      expect(orgsOf(repo, userId)).toEqual(['Room 12', 'My workspace']);
      await signIn();
      expect(orgsOf(repo, userId)).toEqual(['Room 12', 'My workspace']);
    });

    it('whose only workspace was deleted gets one', async () => {
      repo.db.orgs.find((o) => o.name === 'Room 12')!.deletedAt = new Date();
      await signIn();
      expect(orgsOf(repo, userId)).toContain('My workspace');
    });

    it('through the register form (a second tab) gets the same rules', async () => {
      const result = await register('unused', undefined, invite('someone.else@example.test')).catch((e) => e);
      // the provider token is required first: nothing joined
      expect(orgsOf(repo, userId)).toEqual(['Room 12']);
      expect(result).toBeInstanceOf(Error);
    });
  });

  describe('accepting an invite while signed in (join-org)', () => {
    it('joins only the address it was sent to', async () => {
      const user = await repo.createProviderUser({ email: 'teacher@example.test', provider: 'GITHUB', providerId: 'p-x' }, '', '');
      expect(await orgs.acceptInvite(user, invite('other@example.test'))).toBe(false);
      expect(repo.db.usedInvites.size).toBe(0);
      expect(await orgs.acceptInvite(user, invite('Teacher@example.test'))).toMatchObject({ organizationId: inviting.id });
    });
    it('an old invite without an address joins nobody', async () => {
      const user = await repo.createProviderUser({ email: 'teacher@example.test', provider: 'GITHUB', providerId: 'p-y' }, '', '');
      expect(await orgs.acceptInvite(user, invite(undefined))).toBe(false);
    });
  });
});

describe('the generic OIDC provider vouches for the address', () => {
  afterEach(() => vi.unstubAllGlobals());
  const userinfo = (body: any) =>
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })));
  beforeEach(() => {
    Object.assign(process.env, {
      POSTIZ_OAUTH_AUTH_URL: 'https://login.example/auth/v1/oidc/authorize',
      POSTIZ_OAUTH_TOKEN_URL: 'https://login.example/auth/v1/oidc/token',
      POSTIZ_OAUTH_USERINFO_URL: 'https://login.example/auth/v1/oidc/userinfo',
      POSTIZ_OAUTH_CLIENT_ID: 'hashtag',
      POSTIZ_OAUTH_CLIENT_SECRET: 'fake-test-client-secret',
    });
  });

  it('only when userinfo says email_verified: true', async () => {
    const provider = new OauthProvider();
    for (const [answer, verified] of [[true, true], [false, false], ['true', false], [undefined, false]] as const) {
      userinfo({ sub: 's-1', email: 'teacher@example.test', email_verified: answer });
      expect(await provider.getUser('access')).toEqual({ id: 's-1', email: 'teacher@example.test', emailVerified: verified });
    }
  });
});

describe('Settings > Team: every invite names an address', () => {
  it('a copy-link invite without an address is refused', async () => {
    const { validate } = await import('class-validator');
    const { plainToInstance } = await import('class-transformer');
    const { AddTeamMemberDto } = await import('@gitroom/nestjs-libraries/dtos/settings/add.team.member.dto');
    const errors = async (body: any) =>
      (await validate(plainToInstance(AddTeamMemberDto, body))).map((e) => e.property);
    expect(await errors({ role: 'USER', sendEmail: false })).toContain('email');
    expect(await errors({ role: 'USER', sendEmail: false, email: 'not-an-address' })).toContain('email');
    expect(await errors({ role: 'USER', sendEmail: false, email: 'teacher@example.test' })).not.toContain('email');
  });
});
