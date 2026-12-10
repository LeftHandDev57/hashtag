import { describe, expect, it } from 'vitest';
import {
  ioRedis,
  reserveConnectState,
} from '@gitroom/nestjs-libraries/redis/redis.service';

// REDIS_URL is unset in the tests: the in-memory client, which keeps SET NX
describe('reserveConnectState', () => {
  it("never takes over another workspace's state, it asks for a new one", async () => {
    await ioRedis.set('organization:taken', 'org-a', 'EX', 3600, 'NX');
    const states = ['taken', 'fresh'];
    const auth = await reserveConnectState('org-b', async () => ({
      state: states.shift()!,
      url: 'u',
    }));
    expect(auth.state).toBe('fresh');
    expect(await ioRedis.get('organization:taken')).toBe('org-a');
    expect(await ioRedis.get('organization:fresh')).toBe('org-b');
  });

  it('gives up after three collisions', async () => {
    await ioRedis.set('organization:always', 'org-a', 'EX', 3600, 'NX');
    let asked = 0;
    await expect(
      reserveConnectState('org-b', async () => {
        asked++;
        return { state: 'always' };
      })
    ).rejects.toThrow(/connection state/);
    expect(asked).toBe(3);
    expect(await ioRedis.get('organization:always')).toBe('org-a');
  });
});
