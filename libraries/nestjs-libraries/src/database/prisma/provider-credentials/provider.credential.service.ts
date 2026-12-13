import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import { ProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.repository';
import { SharedProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/shared.provider.credential.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { ProviderCredentialDto } from '@gitroom/nestjs-libraries/dtos/integrations/provider.credential.dto';
import {
  ProviderAppKeys,
  setProviderAppKeysLoader,
} from '@gitroom/nestjs-libraries/integrations/provider.app.keys';

// haSHtag: the networks whose app can be LeftHandDev's shared one. Meta only
// (Facebook Pages and Instagram share the 'facebook' keys); every other
// network stays on the workspace's own keys and fails closed without them.
export const SHARED_APP_CREDENTIALS: readonly string[] = ['facebook'];

export class SharedAppKeysError extends Error {}

@Injectable()
export class ProviderCredentialService implements OnModuleInit {
  constructor(
    private _providerCredentialRepository: ProviderCredentialRepository,
    private _encryptionService: EncryptionService,
    private _sharedRepository: SharedProviderCredentialRepository
  ) {}

  // the providers (backend and orchestrator) read the keys through this
  onModuleInit() {
    setProviderAppKeysLoader((organizationId, credentials) =>
      this.getAppKeys(organizationId, credentials)
    );
  }

  // A workspace's own keys win, as a whole row (never mixed with the shared
  // app's fields). Without them, LeftHandDev's shared app for the networks
  // that allow it. Without either: nothing, and the caller fails closed.
  async getAppKeys(
    organizationId: string,
    credentials: string
  ): Promise<ProviderAppKeys | undefined> {
    if (!organizationId) {
      return undefined;
    }

    const row = await this._providerCredentialRepository.getCredentials(
      organizationId,
      credentials
    );
    if (row) {
      return {
        clientId: row.clientId,
        clientSecret: await this._encryptionService.decrypt(row.clientSecret),
        configId: row.configId || undefined,
      };
    }

    if (!SHARED_APP_CREDENTIALS.includes(credentials)) {
      return undefined;
    }

    const shared = await this._sharedRepository.getShared(credentials);
    if (!shared) {
      return undefined;
    }

    return {
      clientId: shared.clientId,
      clientSecret: await this._encryptionService.decrypt(shared.clientSecret),
      configId: shared.configId || undefined,
    };
  }

  // What anyone outside the operator command learns about the shared app:
  // set or not, per network. Never an id, a secret or part of one.
  async sharedStatus(): Promise<Record<string, boolean>> {
    const set = await this._sharedRepository.listSharedIds();
    return Object.fromEntries(
      SHARED_APP_CREDENTIALS.map((id) => [id, set.includes(id)])
    );
  }

  // Only for the operator command (apps/backend/src/hashtag/shared.app.keys.ts),
  // which runs inside the container. No route calls these.
  async setSharedAppKeys(
    credentials: string,
    values: { clientId: string; clientSecret: string; configId: string }
  ) {
    if (!SHARED_APP_CREDENTIALS.includes(credentials)) {
      throw new SharedAppKeysError(
        `Shared app keys are not allowed for ${credentials}`
      );
    }
    if (
      !this._encryptionService.hasProvider() ||
      !this._encryptionService.canEncrypt()
    ) {
      throw new SharedAppKeysError(
        'Shared app keys can only be saved with ENCRYPTION_PROVIDER set'
      );
    }
    const clientId = (values.clientId || '').trim();
    const clientSecret = (values.clientSecret || '').trim();
    const configId = (values.configId || '').trim();
    if (!clientId || !clientSecret || !configId) {
      throw new SharedAppKeysError(
        'The app id, the app secret and the configuration id are all required'
      );
    }

    await this._sharedRepository.setShared(credentials, {
      clientId,
      clientSecret: await this._encryptionService.encrypt(clientSecret),
      configId,
    });
    // which keys changed, never the values
    console.log(`Shared app keys set: ${credentials}`);
  }

  async unsetSharedAppKeys(credentials: string) {
    if (!SHARED_APP_CREDENTIALS.includes(credentials)) {
      throw new SharedAppKeysError(
        `Shared app keys are not allowed for ${credentials}`
      );
    }
    const removed = await this._sharedRepository.unsetShared(credentials);
    console.log(
      `Shared app keys ${removed ? 'removed' : 'were not set'}: ${credentials}`
    );
    return removed;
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
