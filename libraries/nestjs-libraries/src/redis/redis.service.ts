import { Redis } from 'ioredis';

// Create a mock Redis implementation for testing environments
class MockRedis {
  private data: Map<string, any> = new Map();

  async get(key: string) {
    return this.data.get(key);
  }

  async set(key: string, value: any, ...options: any[]) {
    if (options.includes('NX') && this.data.has(key)) {
      return null;
    }
    this.data.set(key, value);
    return 'OK';
  }

  async getdel(key: string) {
    const value = this.data.get(key);
    this.data.delete(key);
    return value ?? null;
  }

  async del(key: string) {
    this.data.delete(key);
    return 1;
  }

  async rpush(key: string, value: any) {
    this.data.set(key, [...(this.data.get(key) || []), value]);
    return this.data.get(key).length;
  }

  async lrange(key: string, start: number, end: number) {
    const list = this.data.get(key) || [];
    return list.slice(start, end === -1 ? undefined : end + 1);
  }

  async expire() {
    return 1;
  }

  // Add other Redis methods as needed for your tests
}

// Use real Redis if REDIS_URL is defined, otherwise use MockRedis
export const ioRedis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 10000,
    })
  : (new MockRedis() as unknown as Redis); // Type cast to Redis to maintain interface compatibility

// haSHtag: a new connection state belongs to one workspace only. It is
// claimed with SET NX; a state that is taken (a provider's short random state
// colliding) asks for a new auth URL, at most three times.
export const reserveConnectState = async <T extends { state: string }>(
  organizationId: string,
  generate: () => Promise<T>,
  seconds = 3600
): Promise<T> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const auth = await generate();
    if (
      (await ioRedis.set(
        `organization:${auth.state}`,
        organizationId,
        'EX',
        seconds,
        'NX'
      )) === 'OK'
    ) {
      return auth;
    }
  }
  throw new Error('Could not reserve a new connection state');
};
