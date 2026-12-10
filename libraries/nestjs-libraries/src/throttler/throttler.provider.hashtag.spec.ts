import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Controller, Get, INestApplication, Module, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerModule } from '@nestjs/throttler';
import {
  clientAddress,
  ThrottlerBehindProxyGuard,
  ThrottlerRealIpGuard,
} from '@gitroom/nestjs-libraries/throttler/throttler.provider';

describe('clientAddress', () => {
  it("takes Cloudflare's CF-Connecting-IP", () => {
    expect(clientAddress({ headers: { 'cf-connecting-ip': '203.0.113.7' }, ip: '172.18.0.5' })).toBe('203.0.113.7');
    expect(clientAddress({ headers: { 'cf-connecting-ip': ' 2001:db8::1 ' }, ip: '172.18.0.5' })).toBe('2001:db8::1');
  });

  it('never takes X-Forwarded-For', () => {
    expect(
      clientAddress({ headers: { 'x-forwarded-for': '6.6.6.6, 172.18.0.2' }, ip: '127.0.0.1' })
    ).toBe('127.0.0.1');
    expect(
      clientAddress({
        headers: { 'x-forwarded-for': '6.6.6.6', 'cf-connecting-ip': '203.0.113.7' },
        ip: '127.0.0.1',
      })
    ).toBe('203.0.113.7');
  });

  it('ignores a CF-Connecting-IP that is not an address, and falls back to the socket', () => {
    for (const bad of ['', 'evil', '1.2.3.4, 5.6.7.8', '999.1.1.1', '<script>']) {
      expect(clientAddress({ headers: { 'cf-connecting-ip': bad }, ip: '10.0.0.9' })).toBe('10.0.0.9');
    }
    expect(clientAddress({ headers: {}, socket: { remoteAddress: '10.0.0.8' } })).toBe('10.0.0.8');
    expect(clientAddress({ headers: {} })).toBe('unknown');
  });

  it('both guards count the same address', async () => {
    const req = { headers: { 'x-forwarded-for': '6.6.6.6', 'cf-connecting-ip': '203.0.113.7' }, ip: '127.0.0.1' };
    const realIp = Object.create(ThrottlerRealIpGuard.prototype);
    const behindProxy = Object.create(ThrottlerBehindProxyGuard.prototype);
    expect(await realIp.getTracker(req)).toBe('203.0.113.7');
    expect(await behindProxy.getTracker(req)).toBe('ip_203.0.113.7');
    expect(await behindProxy.getTracker({ ...req, org: { id: 'o1' }, url: '/posts' })).toBe('o1_posts');
  });
});

// The guard on a route through a real Nest app: the limit is per Cloudflare
// address, and a forged X-Forwarded-For neither gets a fresh bucket nor
// lands others in one
@Controller('/limited')
class LimitedController {
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Get('/')
  hit() {
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
  controllers: [LimitedController],
})
class LimitedModule {}

describe('ThrottlerRealIpGuard in a real Nest app', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [LimitedModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
  });

  const hit = (headers: Record<string, string>) =>
    fetch(`${base}/limited`, { headers }).then((r) => r.status);

  it('counts each Cloudflare address on its own', async () => {
    const a = [];
    for (let i = 0; i < 4; i++) a.push(await hit({ 'cf-connecting-ip': '203.0.113.10' }));
    expect(a).toEqual([200, 200, 200, 429]);
    // another visitor is not affected
    expect(await hit({ 'cf-connecting-ip': '203.0.113.11' })).toBe(200);
  });

  it('a new X-Forwarded-For per request does not get a fresh bucket', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(await hit({ 'cf-connecting-ip': '203.0.113.20', 'x-forwarded-for': `10.9.9.${i}` }));
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });
});
