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

  async upsertCredentials(
    organizationId: string,
    credentials: string,
    updatedById: string,
    values: { clientId: string; clientSecret?: string; configId: string | null }
  ) {
    const { clientSecret, ...rest } = values;
    await this._providerCredential.model.providerCredential.upsert({
      where: { organizationId_credentials: { organizationId, credentials } },
      update: {
        ...rest,
        ...(clientSecret ? { clientSecret } : {}),
        updatedById,
      },
      create: {
        organizationId,
        credentials,
        updatedById,
        ...rest,
        clientSecret: clientSecret!,
      },
      select: { id: true },
    });
  }

  async deleteCredentials(organizationId: string, credentials: string) {
    await this._providerCredential.model.providerCredential.deleteMany({
      where: { organizationId, credentials },
    });
  }
}
