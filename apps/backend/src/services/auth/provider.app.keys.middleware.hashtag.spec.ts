import { describe, expect, it } from 'vitest';
import { ProviderAppKeysMiddleware } from '@gitroom/backend/services/auth/provider.app.keys.middleware';
import { providerAppKeysOrganization } from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

describe('ProviderAppKeysMiddleware', () => {
  const middleware = new ProviderAppKeysMiddleware();

  it("runs the rest of a signed-in request in its workspace's scope", async () => {
    const seen = await new Promise<string | undefined>((resolve) =>
      middleware.use({ org: { id: 'org-a' } } as any, {} as any, () => {
        // an async step later in the request still sees the workspace
        setTimeout(() => resolve(providerAppKeysOrganization()), 5);
      })
    );
    expect(seen).toBe('org-a');
  });

  it('opens no scope without a workspace', () => {
    let seen: string | undefined = 'unset';
    middleware.use({} as any, {} as any, () => {
      seen = providerAppKeysOrganization();
    });
    expect(seen).toBeUndefined();
  });
});
