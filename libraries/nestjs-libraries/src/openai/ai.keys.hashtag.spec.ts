import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AiKeysService } from '@gitroom/nestjs-libraries/openai/ai.keys.service';
import {
  AI_OFF_MESSAGE,
  AiNotConfigured,
  OPENAI_BASE_URL,
  scrubAiKeys,
  scrubbingFetch,
} from '@gitroom/nestjs-libraries/openai/ai.keys';
import { AiCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-credentials/ai.credential.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { generationError } from '@gitroom/nestjs-libraries/openai/generation.error';
import { AgentGraphInsertService } from '@gitroom/nestjs-libraries/agent/agent.graph.insert.service';
import { LoadToolsService } from '@gitroom/nestjs-libraries/chat/load.tools.service';
import { AutopostActivity } from '@gitroom/orchestrator/activities/autopost.activity';

// the agent's memory store connects to Postgres when it is imported
vi.mock('@gitroom/nestjs-libraries/chat/mastra.store', () => ({ pStore: {} }));

// made-up keys, never real ones
const KEY_A = 'sk-proj-fakekeyofworkspaceA0123456789abcd';
const KEY_B = 'sk-proj-fakekeyofworkspaceB0123456789wxyz';
const KEY_ENV = 'sk-proj-fakekeyfromtheenvironment99999999';

const fakeTable = () => {
  const rows: any[] = [];
  return {
    rows,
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
};

// what an OpenAI call sends, and a well-formed answer
const calls: { url: string; auth: string }[] = [];
const chatAnswer = {
  id: 'x',
  object: 'chat.completion',
  created: 1,
  model: 'gpt-6.2-sol',
  choices: [{ index: 0, message: { role: 'assistant', content: 'ok', refusal: null }, finish_reason: 'stop', logprobs: null }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};
const stubFetch = (answer: (url: string) => Response) =>
  vi.stubGlobal('fetch', async (input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    const headers = new Headers(init?.headers || input?.headers);
    calls.push({ url, auth: headers.get('authorization') || '' });
    return answer(url);
  });

describe('AI runs only on the workspace’s own key', () => {
  let table: ReturnType<typeof fakeTable>;
  let encryption: EncryptionService;
  let aiKeys: AiKeysService;
  let logged: string[];

  beforeEach(async () => {
    calls.length = 0;
    table = fakeTable();
    encryption = new EncryptionService();
    await encryption.onModuleInit();
    aiKeys = new AiKeysService(new AiCredentialRepository(table as any), encryption);
    logged = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: any[]) => {
        logged.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('refuses without a key, and without a workspace', async () => {
    await expect(aiKeys.openai('org-none')).rejects.toBeInstanceOf(AiNotConfigured);
    await expect(aiKeys.chatModel('org-none')).rejects.toBeInstanceOf(AiNotConfigured);
    await expect(aiKeys.aiSdkModel('org-none')).rejects.toBeInstanceOf(AiNotConfigured);
    await expect(aiKeys.openai(undefined)).rejects.toBeInstanceOf(AiNotConfigured);
    await expect(aiKeys.requireKey('')).rejects.toBeInstanceOf(AiNotConfigured);
    expect(await aiKeys.hasKey('org-none')).toBe(false);
    expect(new AiNotConfigured().getResponse()).toBe(AI_OFF_MESSAGE);
  });

  it('stays off with an install-wide key and base URL in the environment', async () => {
    vi.stubEnv('OPENAI_API_KEY', KEY_ENV);
    vi.stubEnv('OPENAI_BASE_URL', 'http://10.0.0.1:5432/');
    await expect(aiKeys.openai('org-none')).rejects.toBeInstanceOf(AiNotConfigured);

    await aiKeys.saveKey('org-a', 'user-a', KEY_A);
    const client = await aiKeys.openai('org-a');
    expect(client.apiKey).toBe(KEY_A);
    expect(client.baseURL).toBe(OPENAI_BASE_URL);
  });

  it("uses A's key for A and B's for B, never another's", async () => {
    await aiKeys.saveKey('org-a', 'user-a', KEY_A);
    await aiKeys.saveKey('org-b', 'user-b', KEY_B);
    stubFetch(() => new Response(JSON.stringify(chatAnswer), { status: 200, headers: { 'content-type': 'application/json' } }));

    const openai = new OpenaiService(aiKeys);
    await openai.generatePromptForPicture('org-a', 'a cat').catch(() => undefined);
    await openai.generatePromptForPicture('org-b', 'a dog').catch(() => undefined);
    await (await aiKeys.chatModel('org-a')).invoke('hello');
    await (await aiKeys.chatModel('org-b')).invoke('hello');
    expect(calls.map((c) => c.auth)).toEqual([
      `Bearer ${KEY_A}`,
      `Bearer ${KEY_B}`,
      `Bearer ${KEY_A}`,
      `Bearer ${KEY_B}`,
    ]);
    expect(calls.every((c) => c.url.startsWith(OPENAI_BASE_URL))).toBe(true);

    const model: any = await aiKeys.aiSdkModel('org-b');
    expect(JSON.stringify(model.config.headers())).toContain(KEY_B);
    expect(JSON.stringify(model.config.headers())).not.toContain(KEY_A);
    expect(model.config.url({ path: '/responses' })).toBe(`${OPENAI_BASE_URL}/responses`);

    // B removes its key: B is off again, A is untouched
    await aiKeys.clearKey('org-b', 'user-b');
    await expect(aiKeys.openai('org-b')).rejects.toBeInstanceOf(AiNotConfigured);
    expect((await aiKeys.openai('org-a')).apiKey).toBe(KEY_A);
  });

  it('every OpenaiService method refuses without the workspace key', async () => {
    stubFetch(() => new Response('{}', { status: 500 }));
    const openai = new OpenaiService(aiKeys);
    const runs: Array<() => Promise<unknown>> = [
      () => openai.pickClips('org-none', 't', 'en', [], 1),
      () => openai.generateImage('org-none', 'p'),
      () => openai.generatePromptForPicture('org-none', 'p'),
      () => openai.generateVoiceFromText(undefined, 'p'),
      () => openai.generatePosts('org-none', 'p'),
      () => openai.extractWebsiteText('org-none', 'p'),
      () => openai.separatePosts('org-none', 'p', 100),
      () => openai.generateSlidesFromText(undefined, 'p'),
    ];
    for (const run of runs) {
      await expect(run()).rejects.toBeInstanceOf(AiNotConfigured);
    }
    expect(calls).toHaveLength(0);
  });

  it('stores the key encrypted and never logs or returns it', async () => {
    await aiKeys.saveKey('org-a', 'user-a', `  ${KEY_A}  `);
    expect(table.rows[0].apiKey.startsWith('enc:v1:')).toBe(true);
    expect(JSON.stringify(table.rows)).not.toContain(KEY_A);
    await aiKeys.clearKey('org-a', 'user-a');
    expect(logged.some((l) => l.includes('AI key saved: workspace org-a'))).toBe(true);
    expect(logged.join('\n')).not.toContain(KEY_A);
    expect(logged.join('\n')).not.toContain(KEY_A.slice(-4));
  });

  it('refuses a malformed key or no encryption without quoting the value', async () => {
    const bad = 'not-a-key-but-a-password-123';
    const error: any = await aiKeys.saveKey('org-a', 'user-a', bad).catch((e) => e);
    expect(error.getStatus()).toBe(400);
    expect(JSON.stringify(error.getResponse())).not.toContain(bad);

    vi.spyOn(encryption, 'hasProvider').mockReturnValue(false);
    const noEncryption: any = await aiKeys.saveKey('org-a', 'user-a', KEY_A).catch((e) => e);
    expect(String(noEncryption.message)).toMatch(/ENCRYPTION_PROVIDER/);
    expect(JSON.stringify(noEncryption.getResponse())).not.toContain(KEY_A);
    expect(table.rows).toHaveLength(0);
  });

  it("scrubs a key OpenAI quotes back, before any error or log sees it", async () => {
    await aiKeys.saveKey('org-a', 'user-a', KEY_A);
    const quoted = `Incorrect API key provided: ${KEY_A.slice(0, 8)}****${KEY_A.slice(-4)}. You can find your API key at https://platform.openai.com.`;
    stubFetch(() =>
      new Response(JSON.stringify({ error: { message: quoted, type: 'invalid_request_error', code: 'invalid_api_key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    );
    const openai = new OpenaiService(aiKeys);
    const error: any = await openai.generatePromptForPicture('org-a', 'x').catch((e) => e);
    expect(error.status).toBe(401);
    expect(String(error.message)).toContain('sk-[redacted]');
    expect(String(error.message)).not.toContain(KEY_A.slice(-4));

    const answered = generationError(error);
    expect(JSON.stringify(answered.getResponse())).not.toContain(KEY_A.slice(-4));
    expect(logged.join('\n')).not.toContain(KEY_A.slice(-4));
    expect(scrubAiKeys(`a ${KEY_A} b`)).toBe('a sk-[redacted] b');
  });

  it('the generation error log is scrubbed on its own too', () => {
    const answered = generationError(new Error(`401 Incorrect API key provided: ${KEY_A}`));
    expect(answered.getStatus()).toBe(500);
    expect(logged.join('\n')).toContain('sk-[redacted]');
    expect(logged.join('\n')).not.toContain(KEY_A.slice(-4));
  });

  it('leaves a successful answer untouched', async () => {
    stubFetch(() => new Response('{"ok":"sk-in-a-post-is-not-touched-here"}', { status: 200 }));
    const response = await scrubbingFetch('https://api.openai.com/v1/x');
    expect(await response.text()).toContain('sk-in-a-post');
  });
});

describe('the AI paths without a workspace key', () => {
  it('the public agent graph is off', () => {
    const insert = new AgentGraphInsertService({} as any);
    expect(() => insert.newPost('anything')).toThrow(AiNotConfigured);
  });

  it('the Mastra agent reads the workspace from the request context only', () => {
    const context = (value: any) => ({ get: (k: string) => (k === 'organization' ? value : undefined) });
    expect(LoadToolsService.organizationId(context(JSON.stringify({ id: 'org-a' })))).toBe('org-a');
    expect(LoadToolsService.organizationId(context(undefined))).toBeUndefined();
    expect(LoadToolsService.organizationId(context('not json'))).toBeUndefined();
    expect(LoadToolsService.organizationId(undefined)).toBeUndefined();
  });

  it('an autopost without a key fails once, visibly, without retries', async () => {
    const warned: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((...a: any[]) => warned.push(a.join(' ')));
    const activity = new AutopostActivity({
      startAutopost: async () => {
        throw new AiNotConfigured();
      },
    } as any);
    const failure: any = await activity.autoPost('autopost-1').catch((e) => e);
    expect(failure.nonRetryable).toBe(true);
    expect(failure.type).toBe('ai_not_configured');
    expect(warned.join('\n')).toContain('Autopost autopost-1 skipped');

    const other = new AutopostActivity({
      startAutopost: async () => {
        throw new Error('network');
      },
    } as any);
    const retryable: any = await other.autoPost('autopost-2').catch((e) => e);
    expect(retryable.message).toBe('network');
    expect(retryable.nonRetryable).toBeUndefined();
    vi.restoreAllMocks();
  });
});

describe('no AI client is made anywhere else', () => {
  const repo = process.cwd();
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (['node_modules', 'dist', '.next'].includes(name)) return [];
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  const sources = [join(repo, 'apps'), join(repo, 'libraries')]
    .flatMap(files)
    .filter((f) => /\.tsx?$/.test(f) && !/\.spec\.tsx?$/.test(f))
    .map((f) => ({ path: relative(repo, f), text: readFileSync(f, 'utf8') }));
  const reaching = (pattern: RegExp) =>
    sources.filter((s) => pattern.test(s.text)).map((s) => s.path).sort();

  it('only AiKeysService makes OpenAI clients', () => {
    expect(
      reaching(/new OpenAI\(|new ChatOpenAI\(|createOpenAI\(|from '@ai-sdk\/openai'|new OpenAIEmbeddings\(|new DallEAPIWrapper\(/)
    ).toEqual(['libraries/nestjs-libraries/src/openai/ai.keys.service.ts']);
  });

  it('copilot adapters are always given the workspace client', () => {
    for (const s of sources.filter((s) => /new OpenAIAdapter\(/.test(s.text))) {
      const adapters = s.text.split('new OpenAIAdapter(').slice(1);
      for (const adapter of adapters) {
        expect(adapter.slice(0, 200), s.path).toMatch(/openai: \(await this\._aiKeys\.openai\(organization\.id\)\)/);
      }
    }
  });

  it('the install-wide key only ever switches features off', () => {
    // the remaining reads are gates of features that also need other
    // install-wide keys (clipping, image slides); they can only disable
    expect(reaching(/process\.env\.OPENAI_API_KEY/)).toEqual([
      'libraries/nestjs-libraries/src/upload/upload.factory.ts',
      'libraries/nestjs-libraries/src/videos/images-slides/images.slides.ts',
    ]);
    expect(reaching(/process\.env\.OPENAI_BASE_URL/)).toEqual([]);
  });
});
