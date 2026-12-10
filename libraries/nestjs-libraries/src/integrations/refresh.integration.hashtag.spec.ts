import { describe, expect, it } from 'vitest';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import {
  getProviderAppKeys,
  providerAppKeysOrganization,
  setProviderAppKeysLoader,
  withProviderAppKeys,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

// A token refresh (the orchestrator's refresh workflow, or a backend call made
// in another workspace's request) uses the channel's own workspace keys
describe('RefreshIntegrationService', () => {
  it("refreshes with the channel's workspace keys", async () => {
    setProviderAppKeysLoader(async (org) =>
      org === 'org-b'
        ? { clientId: 'B-ID', clientSecret: 'b-secret-0002' }
        : { clientId: 'A-ID', clientSecret: 'a-secret-0001' }
    );
    const used: Array<{ org?: string; clientId: string }> = [];
    const provider = {
      identifier: 'facebook',
      refreshToken: async () => {
        used.push({
          org: providerAppKeysOrganization(),
          clientId: (await getProviderAppKeys('facebook')).clientId,
        });
        return { accessToken: 'new', refreshToken: 'new-r', expiresIn: 100, id: '1', name: 'n', picture: '', username: '' };
      },
    };
    const saved: string[] = [];
    const service = new RefreshIntegrationService(
      { getSocialIntegration: () => provider } as any,
      {
        createOrUpdateIntegration: async (_a: any, _b: any, org: string) => {
          saved.push(org);
        },
      } as any,
      {} as any
    );
    const channel = {
      id: 'c1',
      organizationId: 'org-b',
      providerIdentifier: 'facebook',
      refreshToken: 'old',
      internalId: '1',
      name: 'n',
      picture: '',
    } as any;

    // outside of any request (the orchestrator)
    await service.refresh(channel);
    // inside another workspace's request
    await withProviderAppKeys('org-a', () => service.refresh(channel));

    expect(used).toEqual([
      { org: 'org-b', clientId: 'B-ID' },
      { org: 'org-b', clientId: 'B-ID' },
    ]);
    expect(saved).toEqual(['org-b', 'org-b']);
  });
});
