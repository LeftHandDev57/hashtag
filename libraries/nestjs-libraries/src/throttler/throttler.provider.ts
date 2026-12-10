import { ThrottlerGuard } from '@nestjs/throttler';
import { ExecutionContext, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { isIP } from 'net';

// haSHtag: the address a rate limit counts. CF-Connecting-IP is set by
// Cloudflare at the edge (a client-sent one is overwritten there) and passes
// the tunnel, Caddy and nginx unchanged. X-Forwarded-For is never used: its
// first value is whatever the client sent, and Caddy replaces it with its own
// peer (cloudflared), which would put every visitor in one bucket.
// Without Cloudflare, the socket address.
export const clientAddress = (req: Record<string, any>): string => {
  const cloudflare = String(req.headers?.['cf-connecting-ip'] || '').trim();
  if (cloudflare && isIP(cloudflare)) {
    return cloudflare;
  }
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
};

const isPublicComment = (method: string, url: string) =>
  method === 'POST' && /^\/public\/posts\/[^/]+\/comments/.test(url);

@Injectable()
export class ThrottlerBehindProxyGuard extends ThrottlerGuard {
  public override async canActivate(
    context: ExecutionContext
  ): Promise<boolean> {
    const { url, method } = context.switchToHttp().getRequest<Request>();
    if (
      (method === 'POST' && url.includes('/public/v1/posts')) ||
      isPublicComment(method, url)
    ) {
      return super.canActivate(context);
    }

    return true;
  }

  protected override async getTracker(
    req: Record<string, any>
  ): Promise<string> {
    if (!req.org) {
      return 'ip_' + clientAddress(req);
    }

    return (
      req.org.id + '_' + (req.url.indexOf('/posts') > -1 ? 'posts' : 'other')
    );
  }
}

// route-level guard for public endpoints, keyed by the client address the
// proxy forwards rather than the org the global guard expects
@Injectable()
export class ThrottlerRealIpGuard extends ThrottlerGuard {
  protected override async getTracker(
    req: Record<string, any>
  ): Promise<string> {
    return clientAddress(req);
  }
}
