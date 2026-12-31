import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { ThrottlerModule } from '@nestjs/throttler';
import { AiKeyController } from '@gitroom/backend/api/routes/ai.key.controller';
import { CopilotController } from '@gitroom/backend/api/routes/copilot.controller';
import { PostsController } from '@gitroom/backend/api/routes/posts.controller';
import { PublicController } from '@gitroom/backend/api/routes/public.controller';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { AiKeysService } from '@gitroom/nestjs-libraries/openai/ai.keys.service';
import { AI_OFF_MESSAGE } from '@gitroom/nestjs-libraries/openai/ai.keys';
import { AiCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-credentials/ai.credential.repository';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { WebhooksService } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';
import { MastraService } from '@gitroom/nestjs-libraries/chat/mastra.service';
import { AgentGraphService } from '@gitroom/nestjs-libraries/agent/agent.graph.service';
import { ShortLinkService } from '@gitroom/nestjs-libraries/short-linking/short.link.service';
import { ExtractContentService } from '@gitroom/nestjs-libraries/openai/extract.content.service';

// the agent's memory store connects to Postgres when it is imported
vi.mock('@gitroom/nestjs-libraries/chat/mastra.store', () => ({ pStore: {} }));

// haSHtag: Settings > AI through the real Nest pipeline (DI, the global
// PoliciesGuard, the controllers), with the table in memory and the sign-in
// replaced by headers: x-test-org / x-test-role stand for AuthMiddleware.
@Injectable()
class TestAuthMiddleware implements NestMiddleware {
  use(req: any, _res: any, next: () => void) {
    if (req.headers['x-test-org']) {
      req.org = {
        id: req.headers['x-test-org'],
        createdAt: new Date(),
        users: [{ role: req.headers['x-test-role'] || 'SUPERADMIN' }],
      };
      req.user = { id: 'user-' + req.headers['x-test-org'] };
    }
    next();
  }
}

const rows: any[] = [];
const table = {
  model: {
    aiCredential: {
      findUnique: async ({ where }: any) => {
        const row = rows.find((r) => r.organizationId === where.organizationId);
        return row ? { apiKey: row.apiKey } : null;
      },
      upsert: async ({ where, update, create }: any) => {
        const row = rows.find((r) => r.organizationId === where.organizationId);
        if (row) Object.assign(row, update);
        else rows.push({ ...create });
        return { id: where.organizationId };
      },
      deleteMany: async ({ where }: any) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].organizationId === where.organizationId) rows.splice(i, 1);
        }
        return { count: before - rows.length };
      },
    },
  },
};

const generatorStarted = vi.fn();

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
  controllers: [AiKeyController, CopilotController, PostsController],
  providers: [
    { provide: APP_GUARD, useClass: PoliciesGuard },
    PermissionsService,
    AiKeysService,
    AiCredentialRepository,
    EncryptionService,
    { provide: PrismaRepository, useValue: table },
    { provide: SubscriptionService, useValue: { getSubscriptionByOrganizationId: async () => null, getSubscription: async () => null } },
    { provide: PostsService, useValue: { countPostsFromDay: async () => 0 } },
    { provide: IntegrationService, useValue: { getIntegrationsList: async () => [] } },
    { provide: WebhooksService, useValue: { getTotal: async () => 0 } },
    { provide: MastraService, useValue: { mastra: async () => { throw new Error('the agent must not start without a key'); } } },
    { provide: AgentGraphService, useValue: { start: (...args: any[]) => { generatorStarted(...args); return (async function* () {})(); } } },
    { provide: ShortLinkService, useValue: {} },
    { provide: ExtractContentService, useValue: {} },
  ],
})
class TestAppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TestAuthMiddleware).forRoutes(AiKeyController, CopilotController, PostsController);
  }
}

// made-up keys, never real ones
const KEY_A = 'sk-proj-fakekeyofworkspaceA0123456789abcd';
const KEY_B = 'sk-proj-fakekeyofworkspaceB0123456789wxyz';

describe('Settings > AI through the real Nest app', () => {
  let app: INestApplication;
  let base: string;
  let aiKeys: AiKeysService;

  const call = async (method: string, path: string, who: { org: string; role?: string }, body?: any) => {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-test-org': who.org, 'x-test-role': who.role || 'SUPERADMIN' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
  };
  const noKeyIn = (text: string) => {
    for (const key of [KEY_A, KEY_B]) {
      expect(text).not.toContain(key);
      expect(text).not.toContain(key.slice(-4));
    }
    expect(text).not.toContain('enc:v1:');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TestAppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    aiKeys = moduleRef.get(AiKeysService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('is off for a new workspace', async () => {
    expect((await call('GET', '/ai-key', { org: 'org-a' })).json).toEqual({ set: false });
  });

  it('an admin saves the key; every answer says only set or not', async () => {
    const saved = await call('PUT', '/ai-key', { org: 'org-a' }, { apiKey: KEY_A });
    expect(saved.status).toBe(200);
    expect(saved.json).toEqual({ set: true });
    const b = await call('PUT', '/ai-key', { org: 'org-b', role: 'ADMIN' }, { apiKey: KEY_B });
    expect(b.json).toEqual({ set: true });
    const status = await call('GET', '/ai-key', { org: 'org-a' });
    expect(status.json).toEqual({ set: true });
    for (const answer of [saved, b, status]) noKeyIn(answer.text);
    expect(rows.every((r) => r.apiKey.startsWith('enc:v1:'))).toBe(true);
    expect((await aiKeys.openai('org-a')).apiKey).toBe(KEY_A);
    expect((await aiKeys.openai('org-b')).apiKey).toBe(KEY_B);
  });

  it('a refused key is never quoted back', async () => {
    const bad = await call('PUT', '/ai-key', { org: 'org-c' }, { apiKey: 'my-real-password-1234567890' });
    expect(bad.status).toBe(400);
    expect(bad.text).not.toContain('my-real-password');
    expect((await call('GET', '/ai-key', { org: 'org-c' })).json).toEqual({ set: false });
  });

  it('a USER gets 403 on every AI key route and changes nothing', async () => {
    const user = { org: 'org-a', role: 'USER' };
    for (const [method, body] of [['GET'], ['PUT', { apiKey: KEY_B }], ['DELETE']] as const) {
      const answer = await call(method, '/ai-key', user, body);
      expect(answer.status, method).toBe(403);
      noKeyIn(answer.text);
    }
    expect((await aiKeys.openai('org-a')).apiKey).toBe(KEY_A);
  });

  it('without a key the copilot and the generator refuse before running', async () => {
    for (const path of ['/copilot/chat', '/copilot/agent']) {
      const answer = await call('POST', path, { org: 'org-none' }, {});
      expect(answer.status, path).toBe(400);
      expect(answer.json?.message, path).toBe(AI_OFF_MESSAGE);
    }
    const generator = await call('POST', '/posts/generator', { org: 'org-none' }, { research: 'x', isPicture: false, format: 'one_short', tone: 'personal' });
    expect(generator.status).toBe(400);
    expect(generator.text).toContain('AI is off for this workspace');
    expect(generatorStarted).not.toHaveBeenCalled();
  });

  it('clearing the key turns AI off for that workspace only', async () => {
    expect((await call('DELETE', '/ai-key', { org: 'org-b', role: 'ADMIN' })).json).toEqual({ set: false });
    expect(await aiKeys.hasKey('org-b')).toBe(false);
    expect(await aiKeys.hasKey('org-a')).toBe(true);
    const copilot = await call('POST', '/copilot/chat', { org: 'org-b' }, {});
    expect(copilot.status).toBe(400);
  });

  it('POST /public/agent is turned off', async () => {
    const controller = Object.create(PublicController.prototype);
    await expect(
      (async () => controller.createAgent({ text: 'x', apiKey: 'anything' }))()
    ).rejects.toMatchObject({ status: 404 });
  });
});
