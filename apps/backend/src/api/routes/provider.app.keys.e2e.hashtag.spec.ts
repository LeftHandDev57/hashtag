import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Injectable,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestMiddleware,
  NestModule,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ProviderCredentialsController } from '@gitroom/backend/api/routes/provider.credentials.controller';
import { IntegrationsController } from '@gitroom/backend/api/routes/integrations.controller';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { ProviderAppKeysMiddleware } from '@gitroom/backend/services/auth/provider.app.keys.middleware';
import { ProviderCredentialService } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.service';
import { ProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.repository';
import { SharedProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/shared.provider.credential.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { WebhooksService } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';

// The real Nest pipeline (DI, the auth-then-keys middleware order, the global
// PoliciesGuard, the controllers and the providers), with only the database
// table in memory and the sign-in replaced by a header:
// x-test-org / x-test-role / x-test-user stand for what AuthMiddleware sets.
@Injectable()
class TestAuthMiddleware implements NestMiddleware {
  use(req: any, _res: any, next: () => void) {
    if (req.headers['x-test-org']) {
      req.org = {
        id: req.headers['x-test-org'],
        createdAt: new Date(),
        users: [{ role: req.headers['x-test-role'] || 'SUPERADMIN' }],
      };
      req.user = { id: req.headers['x-test-user'] || 'user' };
    }
    next();
  }
}

const rows: any[] = [];
const table = {
  model: {
    providerCredential: {
      findUnique: async ({ where, select }: any) => {
        const key = where.organizationId_credentials;
        const row = rows.find((r) => r.organizationId === key.organizationId && r.credentials === key.credentials);
        return row && Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]));
      },
      findMany: async ({ where, select }: any) =>
        rows
          .filter((r) => r.organizationId === where.organizationId)
          .map((row) => Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]))),
      updateMany: async ({ where, data }: any) => {
        const matching = rows.filter((r) => r.organizationId === where.organizationId && r.credentials === where.credentials);
        matching.forEach((r) => Object.assign(r, data, { updatedAt: new Date() }));
        return { count: matching.length };
      },
      create: async ({ data }: any) => {
        rows.push({ configId: null, updatedAt: new Date(), ...data });
        return { id: String(rows.length) };
      },
      deleteMany: async () => ({ count: 0 }),
    },
    // no shared app in this file (see shared.app.keys.e2e.hashtag.spec.ts)
    sharedProviderCredential: {
      findUnique: async () => null,
      findMany: async () => [],
    },
  },
};

@Module({
  controllers: [ProviderCredentialsController, IntegrationsController],
  providers: [
    { provide: APP_GUARD, useClass: PoliciesGuard },
    PermissionsService,
    ProviderCredentialService,
    ProviderCredentialRepository,
    SharedProviderCredentialRepository,
    EncryptionService,
    IntegrationManager,
    { provide: PrismaRepository, useValue: table },
    { provide: SubscriptionService, useValue: {} },
    { provide: WebhooksService, useValue: {} },
    { provide: IntegrationService, useValue: {} },
    { provide: PostsService, useValue: {} },
    { provide: RefreshIntegrationService, useValue: {} },
    { provide: AutomationService, useValue: {} },
  ],
})
class TestAppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(TestAuthMiddleware, ProviderAppKeysMiddleware)
      .forRoutes(ProviderCredentialsController, IntegrationsController);
  }
}

const SECRET_A = 'fake-test-secret-of-workspace-a';
const SECRET_B = 'fake-test-secret-of-workspace-b';

describe('app keys through the real Nest app, two workspaces', () => {
  let app: INestApplication;
  let base: string;

  const call = async (
    method: string,
    path: string,
    who: { org: string; role?: string },
    body?: any
  ) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-test-org': who.org,
        'x-test-role': who.role || 'SUPERADMIN',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('A and B each save their own Meta app', async () => {
    expect((await call('PUT', '/provider-credentials/facebook', { org: 'org-a' }, { clientId: '1001', clientSecret: SECRET_A, configId: '777' })).status).toBe(200);
    expect((await call('PUT', '/provider-credentials/facebook', { org: 'org-b', role: 'ADMIN' }, { clientId: '2002', clientSecret: SECRET_B })).status).toBe(200);
    expect(rows.map((r) => r.clientSecret).every((s) => s.startsWith('enc:v1:'))).toBe(true);
  });

  it('each lists only its own keys, without any secret', async () => {
    const a = await call('GET', '/provider-credentials', { org: 'org-a' });
    const b = await call('GET', '/provider-credentials', { org: 'org-b' });
    expect(a.json.saved.map((s: any) => s.clientId)).toEqual(['1001']);
    expect(b.json.saved.map((s: any) => s.clientId)).toEqual(['2002']);
    for (const answer of [a, b]) {
      expect(answer.text).not.toContain(SECRET_A);
      expect(answer.text).not.toContain(SECRET_B);
      expect(answer.text).not.toContain('enc:v1:');
    }
  });

  it("a connect started in a workspace uses that workspace's app", async () => {
    const a = await call('GET', '/integrations/social/instagram', { org: 'org-a' });
    const b = await call('GET', '/integrations/social/facebook', { org: 'org-b' });
    const none = await call('GET', '/integrations/social/instagram', { org: 'org-none' });
    expect(new URL(a.json.url).searchParams.get('client_id')).toBe('1001');
    expect(new URL(a.json.url).searchParams.get('config_id')).toBe('777');
    expect(new URL(b.json.url).searchParams.get('client_id')).toBe('2002');
    expect(new URL(b.json.url).searchParams.get('config_id')).toBeNull();
    expect(none.json).toEqual({ err: true });
  });

  it('a USER of the workspace gets 403 on every app-key route', async () => {
    const user = { org: 'org-a', role: 'USER' };
    for (const [method, path, body] of [
      ['GET', '/provider-credentials', undefined],
      ['PUT', '/provider-credentials/facebook', { clientId: '666', clientSecret: 'fake-attacker-secret' }],
      ['DELETE', '/provider-credentials/facebook', undefined],
      ['POST', '/integrations/social/instagram/token', { token: 'EAAG' + 'q'.repeat(40) }],
    ] as const) {
      const answer = await call(method, path, user, body);
      expect(answer.status, `${method} ${path}`).toBe(403);
    }
    expect(rows.find((r) => r.organizationId === 'org-a')?.clientId).toBe('1001');
  });

  it('Instagram Login and Threads, still on install-wide keys, cannot start', async () => {
    for (const provider of ['instagram-standalone', 'threads']) {
      const answer = await call('GET', `/integrations/social/${provider}`, { org: 'org-a' });
      expect(answer.json?.url).toBeUndefined();
    }
  });
});
