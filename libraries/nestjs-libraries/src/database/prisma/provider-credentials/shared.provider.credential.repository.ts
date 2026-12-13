import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

// haSHtag: LeftHandDev's shared network app keys (one row per network). Read
// by the key resolver; written only by the operator command, never by a
// route. Nothing here is scoped to a workspace, so no controller may use it.
@Injectable()
export class SharedProviderCredentialRepository {
  constructor(
    private _shared: PrismaRepository<'sharedProviderCredential'>
  ) {}

  getShared(credentials: string) {
    return this._shared.model.sharedProviderCredential.findUnique({
      where: { credentials },
      select: { clientId: true, clientSecret: true, configId: true },
    });
  }

  // which networks have shared keys: names only, never a value
  async listSharedIds(): Promise<string[]> {
    const rows = await this._shared.model.sharedProviderCredential.findMany({
      select: { credentials: true },
    });
    return rows.map((r) => r.credentials);
  }

  async setShared(
    credentials: string,
    values: { clientId: string; clientSecret: string; configId: string }
  ) {
    await this._shared.model.sharedProviderCredential.upsert({
      where: { credentials },
      update: values,
      create: { credentials, ...values },
      select: { id: true },
    });
  }

  async unsetShared(credentials: string) {
    const { count } =
      await this._shared.model.sharedProviderCredential.deleteMany({
        where: { credentials },
      });
    return count > 0;
  }
}
