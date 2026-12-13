import { HttpException, Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { ChatOpenAI, ChatOpenAIFields } from '@langchain/openai';
import { createOpenAI } from '@ai-sdk/openai';
import { AiCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-credentials/ai.credential.repository';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  AiNotConfigured,
  OPENAI_BASE_URL,
  scrubbingFetch,
} from '@gitroom/nestjs-libraries/openai/ai.keys';

export const AI_MODEL = 'gpt-6.2-sol';

type AiSdkModel = ReturnType<ReturnType<typeof createOpenAI>>;

// haSHtag: every AI client is made here, per call, with the key of the
// workspace it works for. There is no install-wide key: without the
// workspace's own key (or without a workspace) it refuses, and it never reads
// OPENAI_API_KEY or OPENAI_BASE_URL from the environment.
@Injectable()
export class AiKeysService {
  constructor(
    private _repository: AiCredentialRepository,
    private _encryptionService: EncryptionService
  ) {}

  private async key(organizationId?: string | null): Promise<string> {
    if (!organizationId) {
      throw new AiNotConfigured();
    }
    const row = await this._repository.get(organizationId);
    if (!row) {
      throw new AiNotConfigured();
    }
    return this._encryptionService.decrypt(row.apiKey);
  }

  async hasKey(organizationId?: string | null) {
    return !!organizationId && !!(await this._repository.get(organizationId));
  }

  // refuses early, before anything else of a request runs
  async requireKey(organizationId?: string | null) {
    await this.key(organizationId);
  }

  async openai(organizationId?: string | null) {
    return new OpenAI({
      apiKey: await this.key(organizationId),
      baseURL: OPENAI_BASE_URL,
      organization: null,
      project: null,
      fetch: scrubbingFetch,
    });
  }

  async chatModel(
    organizationId?: string | null,
    fields: Omit<ChatOpenAIFields, 'apiKey' | 'configuration'> = {}
  ) {
    return new ChatOpenAI({
      model: AI_MODEL,
      ...fields,
      apiKey: await this.key(organizationId),
      configuration: {
        baseURL: OPENAI_BASE_URL,
        organization: null,
        project: null,
        fetch: scrubbingFetch,
      },
    });
  }

  async aiSdkModel(
    organizationId?: string | null,
    modelId = AI_MODEL
  ): Promise<AiSdkModel> {
    return createOpenAI({
      apiKey: await this.key(organizationId),
      baseURL: OPENAI_BASE_URL,
      fetch: scrubbingFetch,
    })(modelId);
  }

  // Settings > AI, the workspace's admins only (see AiKeyController)
  async saveKey(organizationId: string, userId: string, apiKey: string) {
    if (
      !this._encryptionService.hasProvider() ||
      !this._encryptionService.canEncrypt()
    ) {
      throw new HttpException(
        'The AI key can only be saved with ENCRYPTION_PROVIDER set',
        400
      );
    }
    const key = (apiKey || '').trim();
    // the value is never quoted back, not even when it is refused
    if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) {
      throw new HttpException(
        'That does not look like an OpenAI API key (it starts with sk-).',
        400
      );
    }
    await this._repository.set(
      organizationId,
      await this._encryptionService.encrypt(key),
      userId
    );
    console.log(`AI key saved: workspace ${organizationId}, by user ${userId}`);
  }

  async clearKey(organizationId: string, userId: string) {
    const removed = await this._repository.clear(organizationId);
    console.log(
      `AI key ${removed ? 'removed' : 'was not set'}: workspace ${organizationId}, by user ${userId}`
    );
    return removed;
  }
}
