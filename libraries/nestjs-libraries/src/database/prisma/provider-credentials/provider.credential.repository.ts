import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class ProviderCredentialRepository {
  constructor(
    private _providerCredential: PrismaRepository<'providerCredential'>
  ) {}

  // Every read is by the workspace: one workspace never reaches another's keys
  getCredentials(organizationId: string, credentials: string) {
    return this._providerCredential.model.providerCredential.findUnique({
      where: { organizationId_credentials: { organizationId, credentials } },
      select: { clientId: true, clientSecret: true, configId: true },
    });
  }

  listCredentials(organizationId: string) {
    return this._providerCredential.model.providerCredential.findMany({
      where: { organizationId },
      select: {
        credentials: true,
        clientId: true,
        clientSecret: true,
        configId: true,
        updatedAt: true,
      },
      orderBy: { credentials: 'asc' },
    });
  }

  // Race-safe: an update first, so a missing secret never creates a row
  // (the row can be removed between the service's check and this write), and
  // a create that loses a race against another create updates instead.
  // false: there is no row and no secret to create one with.
  async upsertCredentials(
    organizationId: string,
    credentials: string,
    updatedById: string,
    values: { clientId: string; clientSecret?: string; configId: string | null }
  ) {
    const { clientSecret, ...rest } = values;
    const data = {
      ...rest,
      ...(clientSecret ? { clientSecret } : {}),
      updatedById,
    };
    const update = () =>
      this._providerCredential.model.providerCredential.updateMany({
        where: { organizationId, credentials },
        data,
      });

    if ((await update()).count) {
      return true;
    }
    if (!clientSecret) {
      return false;
    }

    try {
      await this._providerCredential.model.providerCredential.create({
        data: { organizationId, credentials, ...data, clientSecret },
        select: { id: true },
      });
      return true;
    } catch (err: any) {
      if (err?.code !== 'P2002') {
        throw err;
      }
      return (await update()).count > 0;
    }
  }

  async deleteCredentials(organizationId: string, credentials: string) {
    await this._providerCredential.model.providerCredential.deleteMany({
      where: { organizationId, credentials },
    });
  }
}
