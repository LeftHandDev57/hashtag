import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

// haSHtag: a workspace's own OpenAI key. Every read and write is by the
// workspace: one workspace never reaches another's key.
@Injectable()
export class AiCredentialRepository {
  constructor(private _aiCredential: PrismaRepository<'aiCredential'>) {}

  get(organizationId: string) {
    return this._aiCredential.model.aiCredential.findUnique({
      where: { organizationId },
      select: { apiKey: true },
    });
  }

  async set(organizationId: string, apiKey: string, updatedById: string) {
    await this._aiCredential.model.aiCredential.upsert({
      where: { organizationId },
      update: { apiKey, updatedById },
      create: { organizationId, apiKey, updatedById },
      select: { id: true },
    });
  }

  async clear(organizationId: string) {
    const { count } = await this._aiCredential.model.aiCredential.deleteMany({
      where: { organizationId },
    });
    return count > 0;
  }
}
