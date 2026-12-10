import { beforeEach, describe, expect, it } from 'vitest';
import {
  findProviderAppKeys,
  getProviderAppKeys,
  MissingProviderAppKeys,
  providerAppKeysOrganization,
  setProviderAppKeysLoader,
  withProviderAppKeys,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

const keys: Record<string, Record<string, { clientId: string; clientSecret: string }>> = {
  'org-a': { facebook: { clientId: 'A-ID', clientSecret: 'a-secret-0001' } },
  'org-b': { facebook: { clientId: 'B-ID', clientSecret: 'b-secret-0002' } },
  'org-empty': {},
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('provider app keys context', () => {
  let calls: string[];

  beforeEach(() => {
    calls = [];
    setProviderAppKeysLoader(async (org, credentials) => {
      calls.push(`${org}/${credentials}`);
      await sleep(5);
      return keys[org]?.[credentials];
    });
  });

  it('fails closed outside of a workspace scope', async () => {
    expect(providerAppKeysOrganization()).toBeUndefined();
    expect(await findProviderAppKeys('facebook')).toBeUndefined();
    await expect(getProviderAppKeys('facebook')).rejects.toBeInstanceOf(
      MissingProviderAppKeys
    );
    expect(calls).toEqual([]);
  });

  it('never falls back to the install-wide env keys', async () => {
    // set by the test setup, like upstream's FACEBOOK_APP_ID/SECRET
    expect(process.env.FACEBOOK_APP_ID).toBeTruthy();
    await withProviderAppKeys('org-empty', async () => {
      expect(await findProviderAppKeys('facebook')).toBeUndefined();
      await expect(getProviderAppKeys('facebook')).rejects.toThrow(
        /no facebook app keys/
      );
    });
  });

  it('gives each workspace only its own keys, also when running at once', async () => {
    const run = (org: string) =>
      withProviderAppKeys(org, async () => {
        await sleep(org === 'org-a' ? 15 : 1);
        const first = await getProviderAppKeys('facebook');
        await sleep(3);
        return { org: providerAppKeysOrganization(), first };
      });

    const [a, b] = await Promise.all([run('org-a'), run('org-b')]);
    expect(a.org).toBe('org-a');
    expect(a.first.clientId).toBe('A-ID');
    expect(b.org).toBe('org-b');
    expect(b.first.clientId).toBe('B-ID');
  });

  it("an inner scope (the channel's workspace) wins over the outer one", async () => {
    await withProviderAppKeys('org-a', async () => {
      const inner = await withProviderAppKeys('org-b', () =>
        getProviderAppKeys('facebook')
      );
      expect(inner.clientId).toBe('B-ID');
      expect((await getProviderAppKeys('facebook')).clientId).toBe('A-ID');
    });
  });

  it('loads the keys once per scope', async () => {
    await withProviderAppKeys('org-a', async () => {
      await Promise.all([
        getProviderAppKeys('facebook'),
        getProviderAppKeys('facebook'),
      ]);
      await getProviderAppKeys('facebook');
    });
    expect(calls).toEqual(['org-a/facebook']);
  });

  it('a failing or incomplete load counts as no keys', async () => {
    setProviderAppKeysLoader(async (org) => {
      if (org === 'org-a') {
        throw new Error('database down');
      }
      return { clientId: 'B-ID', clientSecret: '' };
    });
    await withProviderAppKeys('org-a', async () => {
      await expect(getProviderAppKeys('facebook')).rejects.toBeInstanceOf(
        MissingProviderAppKeys
      );
    });
    await withProviderAppKeys('org-b', async () => {
      expect(await findProviderAppKeys('facebook')).toBeUndefined();
    });
  });

  it('an empty workspace id never loads anything', async () => {
    await withProviderAppKeys('', async () => {
      expect(await findProviderAppKeys('facebook')).toBeUndefined();
    });
    expect(calls).toEqual([]);
  });
});
