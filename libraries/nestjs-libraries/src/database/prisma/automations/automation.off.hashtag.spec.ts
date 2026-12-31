// haSHtag: a Meta webhook carries no workspace, so it can't be verified yet and
// no automation rule may be switched on, whatever the environment says.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';

vi.mock('@gitroom/helpers/utils/automations.enabled', () => ({
  automationsEnabled: vi.fn(() => true),
  automationWebhooksEnabled: () => true,
  automationWebhooksOnly: () => false,
}));

describe('automations are not switched on', () => {
  const repository = {
    getAutomation: vi.fn(async () => ({ id: 'rule', platform: 'instagram' })),
    changeActivation: vi.fn(async () => true),
  };
  const service = new AutomationService(
    repository as any,
    { getAllAutomations: () => [{ identifier: 'instagram', actions: [] }] } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );

  beforeEach(() => {
    delete process.env.STRIPE_PUBLISHABLE_KEY;
    vi.mocked(automationsEnabled).mockReturnValue(true);
    vi.spyOn(service, 'subscribePlatformSoon' as any).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('offers no platform', () => {
    expect(service.getAutomationTypes()).toEqual([]);
  });

  it('refuses to switch on a rule that already exists', async () => {
    await expect(service.changeActivation('org', 'rule', true)).rejects.toMatchObject({ status: 400 });
    expect(repository.changeActivation).not.toHaveBeenCalled();
  });

  it('still lets a rule be switched off', async () => {
    await service.changeActivation('org', 'rule', false);
    expect(repository.changeActivation).toHaveBeenCalledWith('org', 'rule', false);
  });
});
