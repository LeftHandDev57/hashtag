import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Sentry from '@sentry/nestjs';
import { createTransport } from '@sentry/core';
import {
  ignoreSecretRequestBody,
  sentryScrubHooks,
} from '@gitroom/nestjs-libraries/sentry/initialize.sentry';

const SECRET = 'fake-test-secret-of-workspace-a';
const TOKEN = 'EAAG' + 'z'.repeat(80);

// What Sentry would send, captured instead of sent
let sent: string[] = [];
const transport = (options: any) =>
  createTransport(options, async (request: any) => {
    sent.push(
      typeof request.body === 'string'
        ? request.body
        : Buffer.from(request.body).toString()
    );
    return { statusCode: 200 };
  });

const init = (withHooks: boolean) =>
  Sentry.init({
    dsn: 'https://public@o0.ingest.example.invalid/1',
    defaultIntegrations: false,
    // the integration that copies the request (and its body) into an event
    integrations: [Sentry.requestDataIntegration()],
    transport,
    ...(withHooks ? sentryScrubHooks : {}),
  });

// an error while handling a request, with the body Sentry recorded for it
const failWith = async (method: string, url: string, body: any) => {
  Sentry.withScope((scope) => {
    scope.setSDKProcessingMetadata({
      normalizedRequest: {
        method,
        url: `https://hashtag.example${url}`,
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify(body),
      },
    });
    Sentry.captureException(new Error('Unique constraint failed (P2002)'));
  });
  await Sentry.flush(2000);
};

const routes: Array<[string, string, any]> = [
  ['PUT', '/provider-credentials/facebook', { clientId: '1001', clientSecret: SECRET, configId: '7' }],
  ['POST', '/integrations/social/instagram/token', { token: TOKEN }],
];

describe('Sentry never receives an app secret or a pasted token', () => {
  beforeEach(() => {
    sent = [];
  });
  afterAll(async () => {
    await Sentry.close(2000);
  });

  describe('the check itself sees the body (without the scrubber)', () => {
    beforeAll(() => init(false));
    it('records the request body of an error event', async () => {
      await failWith(...routes[0]);
      expect(sent.join('\n')).toContain(SECRET);
    });
  });

  describe('with the scrubber of the backend and orchestrator', () => {
    beforeAll(() => init(true));
    for (const [method, url, body] of routes) {
      it(`${method} ${url}: the error event has no secret`, async () => {
        await failWith(method, url, body);
        const event = sent.join('\n');
        expect(event).toContain('Unique constraint failed');
        expect(event).not.toContain(SECRET);
        expect(event).not.toContain(TOKEN);
      });
    }

    it('also scrubs the keys when the body arrives parsed', () => {
      const event = sentryScrubHooks.beforeSend({
        request: { data: { clientId: '1001', clientSecret: SECRET, token: TOKEN } },
      });
      expect(JSON.stringify(event)).not.toContain(SECRET);
      expect(JSON.stringify(event)).not.toContain(TOKEN);
      expect(event.request.data.clientId).toBe('1001');
    });
  });

  it('does not record the bodies of these routes at all', () => {
    expect(ignoreSecretRequestBody('/provider-credentials/facebook')).toBe(true);
    expect(ignoreSecretRequestBody('https://hashtag.example/api/provider-credentials/facebook')).toBe(true);
    expect(ignoreSecretRequestBody('/integrations/social/instagram/token')).toBe(true);
    expect(ignoreSecretRequestBody('/integrations/social/instagram/token/')).toBe(true);
    expect(ignoreSecretRequestBody('/integrations/social-connect/instagram')).toBe(true);
    expect(ignoreSecretRequestBody('/integrations/social/instagram')).toBe(false);
    expect(ignoreSecretRequestBody('/posts')).toBe(false);
  });
});
