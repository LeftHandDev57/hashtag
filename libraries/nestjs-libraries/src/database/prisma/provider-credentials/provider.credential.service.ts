import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import { ProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { ProviderCredentialDto } from '@gitroom/nestjs-libraries/dtos/integrations/provider.credential.dto';
import {
  ProviderAppKeys,
  setProviderAppKeysLoader,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

@Injectable()
export class ProviderCredentialService implements OnModuleInit {
  constructor(
    private _providerCredentialRepository: ProviderCredentialRepository,
    private _encryptionService: EncryptionService
  ) {}

  // the providers (backend and orchestrator) read the keys through this
  onModuleInit() {
    setProviderAppKeysLoader((organizationId, credentials) =>
      this.getAppKeys(organizationId, credentials)
    );
  }

  async getAppKeys(
    organizationId: string,
    credentials: string
  ): Promise<ProviderAppKeys | undefined> {
    const row = await this._providerCredentialRepository.getCredentials(
      organizationId,
      credentials
    );
    if (!row) {
      return undefined;
    }

    return {
      clientId: row.clientId,
      clientSecret: await this._encryptionService.decrypt(row.clientSecret),
      configId: row.configId || undefined,
    };
  }

  // What a workspace admin sees: never the secret, only its last characters
  async listCredentials(organizationId: string) {
    const rows = await this._providerCredentialRepository.listCredentials(
      organizationId
    );

    return Promise.all(
      rows.map(async ({ clientSecret, ...row }) => ({
        ...row,
        configId: row.configId || '',
        secretEnd: await this._encryptionService
          .decrypt(clientSecret)
          .then((secret) => (secret.length > 8 ? secret.slice(-4) : ''))
          .catch(() => ''),
      }))
    );
  }

  async saveCredentials(
    organizationId: string,
    userId: string,
    credentials: string,
    body: ProviderCredentialDto
  ) {
    // app secrets are only ever stored encrypted
    if (
      !this._encryptionService.hasProvider() ||
      !this._encryptionService.canEncrypt()
    ) {
      throw new HttpException(
        'App keys can only be saved with ENCRYPTION_PROVIDER set',
        400
      );
    }

    const exists = await this._providerCredentialRepository.getCredentials(
      organizationId,
      credentials
    );
    // an empty secret keeps the saved one
    if (!exists && !body.clientSecret) {
      throw new HttpException('The app secret is required', 400);
    }

    const saved = await this._providerCredentialRepository.upsertCredentials(
      organizationId,
      credentials,
      userId,
      {
        clientId: body.clientId,
        clientSecret: body.clientSecret
          ? await this._encryptionService.encrypt(body.clientSecret)
          : undefined,
        configId: body.configId || null,
      }
    );
    // removed meanwhile: an empty secret has nothing left to keep
    if (!saved) {
      throw new HttpException(
        'These app keys were removed meanwhile, enter the app secret again',
        409
      );
    }

    // who changed which keys, never the values
    console.log(
      `App keys saved: workspace ${organizationId}, ${credentials}, by user ${userId}`
    );
  }

  async deleteCredentials(
    organizationId: string,
    userId: string,
    credentials: string
  ) {
    await this._providerCredentialRepository.deleteCredentials(
      organizationId,
      credentials
    );

    console.log(
      `App keys removed: workspace ${organizationId}, ${credentials}, by user ${userId}`
    );
  }
}
