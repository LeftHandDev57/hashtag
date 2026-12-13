import { beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenException, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProviderCredentialsController } from '@gitroom/backend/api/routes/provider.credentials.controller';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';

// The real guard and permissions service, as the backend runs them without
// billing (self-hosted: STRIPE_PUBLISHABLE_KEY unset)
const permissions = new PermissionsService(
  {} as any,
  {} as any,
  {} as any,
  {} as any
);
const guard = new PoliciesGuard(new Reflector(), permissions);

const contextFor = (
  handler: (...args: any[]) => any,
  role: 'USER' | 'ADMIN' | 'SUPERADMIN',
  path: string
) =>
  ({
    getHandler: () => handler,
    getClass: () => ProviderCredentialsController,
    switchToHttp: () => ({
      getRequest: () => ({
        path,
        query: {},
        org: {
          id: 'org-a',
          createdAt: new Date(),
          users: [{ role }],
        },
      }),
    }),
  } as any);

const keyRoutes: Array<[string, (...args: any[]) => any]> = [
  ['GET /provider-credentials', ProviderCredentialsController.prototype.listCredentials],
  ['PUT /provider-credentials/:credentials', ProviderCredentialsController.prototype.saveCredentials],
  ['DELETE /provider-credentials/:credentials', ProviderCredentialsController.prototype.deleteCredentials],
  ['POST /integrations/social/:integration/token', IntegrationsController.prototype.connectWithToken],
];

describe('who can manage app keys', () => {
  for (const [route, handler] of keyRoutes) {
    it(`${route}: a USER gets 403`, async () => {
      const path = route.split(' ')[1].replace(':credentials', 'facebook').replace(':integration', 'instagram');
      const denied = guard.canActivate(contextFor(handler, 'USER', path));
      await expect(denied).rejects.toBeInstanceOf(ForbiddenException);
      await expect(denied).rejects.toMatchObject({ status: 403 });
    });

    it(`${route}: ADMIN and SUPERADMIN of the workspace pass`, async () => {
      const path = route.split(' ')[1].replace(':credentials', 'facebook').replace(':integration', 'instagram');
      expect(await guard.canActivate(contextFor(handler, 'ADMIN', path))).toBe(true);
      expect(await guard.canActivate(contextFor(handler, 'SUPERADMIN', path))).toBe(true);
    });
  }

  it('other sections stay open without billing, as upstream', async () => {
    const ability = await permissions.check('org-a', new Date(), 'USER', [
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ['create' as any, 'channel' as any],
    ]);
    expect(ability.can('create' as any, 'channel' as any)).toBe(true);
  });
});

describe('ProviderCredentialsController', () => {
  const SECRET = 'fake-test-secret-of-workspace-a';
  let calls: any[];
  let controller: ProviderCredentialsController;

  beforeEach(() => {
    calls = [];
    const service = {
      listCredentials: async (org: string) => {
        calls.push(['list', org]);
        return org === 'org-a'
          ? [{ credentials: 'facebook', clientId: '111', configId: '', secretEnd: '8f90', updatedAt: new Date() }]
          : [];
      },
      saveCredentials: async (...args: any[]) => {
        calls.push(['save', ...args]);
      },
      deleteCredentials: async (...args: any[]) => {
        calls.push(['delete', ...args]);
      },
      // the shared app's state: no workspace argument, set or not only
      sharedStatus: async () => ({ facebook: true }),
    };
    controller = new ProviderCredentialsController(
      service as any,
      new IntegrationManager()
    );
  });

  it('lists the Meta app keys set with Facebook Pages and Instagram', async () => {
    const answer = await controller.listCredentials({ id: 'org-a' } as any);
    const meta = answer.available.find((a) => a.id === 'facebook');
    expect(meta?.configId).toBe(true);
    expect(meta?.providers.map((p) => p.identifier).sort()).toEqual([
      'facebook',
      'instagram',
    ]);
    expect(meta?.providers.every((p) => p.tokenPaste)).toBe(true);
    // Instagram Login (standalone) keeps its own app and is not listed here
    expect(
      answer.available.flatMap((a) => a.providers.map((p) => p.identifier))
    ).not.toContain('instagram-standalone');
  });

  it('works on the request workspace only', async () => {
    await controller.listCredentials({ id: 'org-b' } as any);
    await controller.saveCredentials(
      { id: 'org-b' } as any,
      { id: 'user-b' } as any,
      'facebook',
      { clientId: '222', clientSecret: SECRET }
    );
    await controller.deleteCredentials({ id: 'org-b' } as any, { id: 'user-b' } as any, 'facebook');
    expect(calls.map((c) => c[1])).toEqual(['org-b', 'org-b', 'org-b']);
  });

  it('answers without any secret', async () => {
    const list = await controller.listCredentials({ id: 'org-a' } as any);
    const saved = await controller.saveCredentials(
      { id: 'org-a' } as any,
      { id: 'user-a' } as any,
      'facebook',
      { clientId: '111', clientSecret: SECRET }
    );
    expect(JSON.stringify(list)).not.toContain(SECRET);
    expect(saved).toEqual({ saved: true });
    expect(list.shared).toEqual({ facebook: true });
  });

  it('refuses unknown key sets', async () => {
    await expect(
      controller.saveCredentials(
        { id: 'org-a' } as any,
        { id: 'user-a' } as any,
        'not-a-network',
        { clientId: '1', clientSecret: SECRET }
      )
    ).rejects.toBeInstanceOf(HttpException);
    expect(calls).toEqual([]);
  });
});
