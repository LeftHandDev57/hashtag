import { afterEach, describe, expect, it } from 'vitest';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';

// haSHtag: providers that still read install-wide app keys stay off
describe('providers on install-wide app keys', () => {
  const manager = new IntegrationManager();
  const offline = ['instagram-standalone', 'threads'];

  afterEach(() => {
    for (const key of ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'THREADS_APP_ID', 'THREADS_APP_SECRET']) {
      delete process.env[key];
    }
  });

  it('can never be connected and are not listed', async () => {
    const allowed = manager.getAllowedSocialsIntegrations();
    const listed = (await manager.getAllIntegrations()).social.map((p: any) => p.identifier);
    for (const identifier of offline) {
      expect(allowed).not.toContain(identifier);
      expect(listed).not.toContain(identifier);
      expect(manager.getLinkableSocialsIntegrations()).not.toContain(identifier);
    }
    // the workspace-key providers and keyless ones stay
    expect(allowed).toEqual(expect.arrayContaining(['instagram', 'facebook', 'bluesky']));
  });

  it('refuse to start when one of their keys is set', () => {
    expect(() => manager.onModuleInit()).not.toThrow();
    process.env.THREADS_APP_SECRET = 'x';
    expect(() => manager.onModuleInit()).toThrow(/THREADS_APP_SECRET/);
    delete process.env.THREADS_APP_SECRET;
    process.env.INSTAGRAM_APP_ID = 'x';
    expect(() => manager.onModuleInit()).toThrow(/INSTAGRAM_APP_ID/);
  });
});
