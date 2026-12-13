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

// haSHtag shared Meta app. The real Nest pipeline (DI, the auth-then-keys middleware order, the global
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
const sharedRows: any[] = [];
const pick = (row: any, select: any) =>
  row && Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]));
const table = {
  model: {
    providerCredential: {
      findUnique: async ({ where, select }: any) => {
        const key = where.organizationId_credentials;
        return pick(rows.find((r) => r.organizationId === key.organizationId && r.credentials === key.credentials), select);
      },
      findMany: async ({ where, select }: any) =>
        rows.filter((r) => r.organizationId === where.organizationId).map((row) => pick(row, select)),
      updateMany: async ({ where, data }: any) => {
        const matching = rows.filter((r) => r.organizationId === where.organizationId && r.credentials === where.credentials);
        matching.forEach((r) => Object.assign(r, data, { updatedAt: new Date() }));
        return { count: matching.length };
      },
      create: async ({ data }: any) => {
        rows.push({ configId: null, updatedAt: new Date(), ...data });
        return { id: String(rows.length) };
      },
      deleteMany: async ({ where }: any) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].organizationId === where.organizationId && rows[i].credentials === where.credentials) rows.splice(i, 1);
        }
        return { count: before - rows.length };
      },
    },
    sharedProviderCredential: {
      findUnique: async ({ where, select }: any) =>
        pick(sharedRows.find((r) => r.credentials === where.credentials), select) ?? null,
      findMany: async ({ select }: any) => sharedRows.map((row) => pick(row, select)),
      upsert: async ({ where, update, create }: any) => {
        const row = sharedRows.find((r) => r.credentials === where.credentials);
        if (row) Object.assign(row, update);
        else sharedRows.push({ ...create });
        return { id: where.credentials };
      },
      deleteMany: async ({ where }: any) => {
        const before = sharedRows.length;
        for (let i = sharedRows.length - 1; i >= 0; i--) {
          if (sharedRows[i].credentials === where.credentials) sharedRows.splice(i, 1);
        }
        return { count: before - sharedRows.length };
      },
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

// made-up values, never real keys
const SHARED_ID = '5550001';
const SHARED_SECRET = 'fake-shared-secret-of-lefthanddev';
const SHARED_CONFIG = '8880001';
const SECRET_A = 'fake-test-secret-of-workspace-a';
const SECRET_B = 'fake-test-secret-of-workspace-b';

describe("LeftHandDev's shared Meta app through the real Nest app", () => {
  let app: INestApplication;
  let base: string;
  let service: ProviderCredentialService;

  const call = async (method: string, path: string, who: { org: string; role?: string }, body?: any) => {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-test-org': who.org, 'x-test-role': who.role || 'SUPERADMIN' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
  };
  const connectUrl = async (org: string, provider = 'instagram') => {
    const answer = await call('GET', `/integrations/social/${provider}`, { org });
    return answer.json?.url ? new URL(answer.json.url).searchParams : undefined;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    service = moduleRef.get(ProviderCredentialService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('without the shared app, a workspace with no keys fails closed', async () => {
    expect(await connectUrl('org-none')).toBeUndefined();
    expect((await call('GET', '/provider-credentials', { org: 'org-none' })).json.shared).toEqual({ facebook: false });
  });

  it('with the shared app set, a workspace with no keys connects through it with its config_id', async () => {
    await service.setSharedAppKeys('facebook', { clientId: SHARED_ID, clientSecret: SHARED_SECRET, configId: SHARED_CONFIG });
    expect(sharedRows[0].clientSecret.startsWith('enc:v1:')).toBe(true);
    expect(JSON.stringify(sharedRows)).not.toContain(SHARED_SECRET);
    for (const provider of ['instagram', 'facebook']) {
      const params = await connectUrl('org-none', provider);
      expect(params?.get('client_id'), provider).toBe(SHARED_ID);
      expect(params?.get('config_id'), provider).toBe(SHARED_CONFIG);
      expect(params?.get('scope'), provider).toBeNull();
    }
  });

  it("a workspace's own keys win over the shared app, as a whole row", async () => {
    expect((await call('PUT', '/provider-credentials/facebook', { org: 'org-a' }, { clientId: '1001', clientSecret: SECRET_A, configId: '777' })).status).toBe(200);
    // B's own app has no config_id: it must not borrow the shared one
    expect((await call('PUT', '/provider-credentials/facebook', { org: 'org-b', role: 'ADMIN' }, { clientId: '2002', clientSecret: SECRET_B })).status).toBe(200);
    const a = await connectUrl('org-a');
    const b = await connectUrl('org-b');
    expect(a?.get('client_id')).toBe('1001');
    expect(a?.get('config_id')).toBe('777');
    expect(b?.get('client_id')).toBe('2002');
    expect(b?.get('config_id')).toBeNull();
    expect((await connectUrl('org-none'))?.get('client_id')).toBe(SHARED_ID);
  });

  it('workspace admins see only "set", never the shared id, secret or config', async () => {
    for (const who of [{ org: 'org-none' }, { org: 'org-a' }, { org: 'org-b', role: 'ADMIN' }]) {
      const answer = await call('GET', '/provider-credentials', who);
      expect(answer.status).toBe(200);
      expect(answer.json.shared).toEqual({ facebook: true });
      for (const value of [SHARED_ID, SHARED_SECRET, SHARED_CONFIG, SHARED_SECRET.slice(-4), 'enc:v1:']) {
        expect(answer.text, `${who.org} ${value}`).not.toContain(value);
      }
    }
  });

  it("a workspace admin's writes only ever touch the workspace's own row", async () => {
    const before = JSON.stringify(sharedRows);
    await call('PUT', '/provider-credentials/facebook', { org: 'org-c', role: 'ADMIN' }, { clientId: '3003', clientSecret: 'fake-test-secret-c' });
    await call('DELETE', '/provider-credentials/facebook', { org: 'org-c', role: 'ADMIN' });
    await call('DELETE', '/provider-credentials/facebook', { org: 'org-none' });
    expect(JSON.stringify(sharedRows)).toBe(before);
    expect((await connectUrl('org-c'))?.get('client_id')).toBe(SHARED_ID);
  });

  it('there is no route to the shared keys', async () => {
    for (const [method, path] of [
      ['GET', '/provider-credentials/shared'],
      ['PUT', '/provider-credentials/shared'],
      ['PUT', '/provider-credentials/shared/facebook'],
      ['DELETE', '/provider-credentials/shared/facebook'],
      ['PUT', '/provider-credentials/facebook/shared'],
    ] as const) {
      const body = method === 'GET' ? undefined : { clientId: '666', clientSecret: 'fake-attacker-secret', configId: '1' };
      const answer = await call(method, path, { org: 'org-a' }, body);
      expect(answer.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    }
    expect(sharedRows[0].clientId).toBe(SHARED_ID);
  });

  it('a USER gets 403, and other networks never use the shared app', async () => {
    expect((await call('GET', '/provider-credentials', { org: 'org-none', role: 'USER' })).status).toBe(403);
    for (const provider of ['instagram-standalone', 'threads', 'linkedin', 'x']) {
      expect((await connectUrl('org-none', provider))?.get('client_id'), provider).not.toBe(SHARED_ID);
    }
  });

  it('unsetting the shared app makes workspaces without keys fail closed again', async () => {
    expect(await service.unsetSharedAppKeys('facebook')).toBe(true);
    expect(await connectUrl('org-none')).toBeUndefined();
    expect((await connectUrl('org-a'))?.get('client_id')).toBe('1001');
  });
});
