import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { withProviderAppKeys } from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

// haSHtag: runs after the auth middleware, so every provider call of a
// signed-in request uses the app keys of the request's own workspace
@Injectable()
export class ProviderAppKeysMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    const organizationId: string | undefined = req.org?.id;
    if (!organizationId) {
      return next();
    }

    return withProviderAppKeys(organizationId, () => next());
  }
}
