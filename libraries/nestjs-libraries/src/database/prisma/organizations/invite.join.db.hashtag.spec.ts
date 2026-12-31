import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';

// haSHtag: the invite writes against a real Postgres. Opt-in, it needs a
// throwaway database with the schema pushed:
//   HASHTAG_TEST_DATABASE_URL=postgresql://... pnpm run test:hashtag
// Every row it makes carries a run id and is deleted at the end.
const url = process.env.HASHTAG_TEST_DATABASE_URL;

describe.skipIf(!url)('invites on a real database', () => {
  const run = `t${Date.now()}`;
  let prisma: PrismaClient;
  let repository: OrganizationRepository;
  let orgs: OrganizationService;
  let auth: AuthService;
  let profile: { id: string; email: string };
  let inviting: string;
  const invite = (email: string, id: string) => ({ id: `${run}-${id}`, orgId: inviting, role: 'USER' as const, email });
  const register = (token: string, company: string | undefined, addToOrg: any) =>
    auth.routeAuth('GITHUB' as any, { provider: 'GITHUB', providerToken: token, company } as any, '203.0.113.9', 'agent', addToOrg);
  const firstSignIn = async (addToOrg: any) =>
    (await auth.checkExists('GITHUB', 'code', undefined, 's', 's', undefined, addToOrg)).token!;
  const memberships = (userId: string) =>
    prisma.userOrganization.findMany({ where: { userId }, include: { organization: true }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    const wrap = { model: prisma } as any;
    repository = new OrganizationRepository(wrap, wrap, wrap, wrap);
    orgs = new OrganizationService(repository, { hasEmailProvider: () => false } as any);
    auth = new AuthService(
      { getUserByProvider: (providerId: string, providerName: any) => prisma.user.findFirst({ where: { providerId, providerName } }) } as any,
      orgs,
      {} as any,
      { getProvider: () => ({ getToken: async () => 'access', getUser: async () => profile }) } as any,
      { lead: async (): Promise<void> => undefined } as any,
      {} as any,
      {} as any
    );
    const owner = await repository.createProviderUser({ email: `${run}-owner@example.test`, provider: 'GITHUB', providerId: `${run}-owner` }, '', '');
    inviting = (await repository.createOrgForUser(owner.id, `${run} LeftHandDev`)).id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const users = await prisma.user.findMany({ where: { email: { startsWith: run } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    const orgIds = (await prisma.userOrganization.findMany({ where: { userId: { in: ids } } })).map((m) => m.organizationId);
    await prisma.userOrganization.deleteMany({ where: { OR: [{ userId: { in: ids } }, { organizationId: { in: orgIds } }] } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('an invited first sign-in: a user like upstream makes, a member of the inviting workspace only', async () => {
    profile = { id: `${run}-a`, email: `${run}-A@Example.test` };
    const addToOrg = invite(`${run}-a@example.test`, 'inv-a');
    await register(await firstSignIn(addToOrg), undefined, addToOrg);

    const user = await prisma.user.findFirstOrThrow({ where: { providerId: `${run}-a` } });
    expect(user).toMatchObject({
      email: `${run}-A@Example.test`,
      providerName: 'GITHUB',
      activated: true,
      password: '',
      timezone: 0,
      ip: '203.0.113.9',
      agent: 'agent',
      inviteId: `${run}-inv-a`,
    });
    const member = await memberships(user.id);
    expect(member.map((m) => [m.organizationId, m.role, m.disabled])).toEqual([[inviting, 'USER', false]]);
  });

  it('the same invite does not join a second person', async () => {
    profile = { id: `${run}-b`, email: `${run}-a@example.test` };
    const addToOrg = invite(`${run}-a@example.test`, 'inv-a');
    await register(await firstSignIn(addToOrg), undefined, addToOrg);
    const user = await prisma.user.findFirstOrThrow({ where: { providerId: `${run}-b` } });
    const member = await memberships(user.id);
    expect(member).toHaveLength(1);
    expect(member[0]).toMatchObject({ role: 'SUPERADMIN', organization: { name: 'My workspace', allowTrial: true, isTrailing: true } });
    expect(member[0].organization.apiKey).toBeTruthy();
  });

  it('a user whose only membership is disabled gets a workspace on sign-in, once', async () => {
    profile = { id: `${run}-c`, email: `${run}-c@example.test` };
    await register(await firstSignIn(false), 'Room 12', false);
    const user = await prisma.user.findFirstOrThrow({ where: { providerId: `${run}-c` } });
    await prisma.userOrganization.updateMany({ where: { userId: user.id }, data: { disabled: true } });

    await auth.checkExists('GITHUB', 'code', undefined, 's', 's', undefined, false);
    await auth.checkExists('GITHUB', 'code', undefined, 's', 's', undefined, false);
    const member = await memberships(user.id);
    expect(member.map((m) => [m.organization.name, m.disabled])).toEqual([
      ['Room 12', true],
      ['My workspace', false],
    ]);
  });
});
