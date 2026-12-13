import { Injectable } from '@nestjs/common';
import { ApplicationFailure } from '@temporalio/common';
import {
  AI_OFF_MESSAGE,
  AiNotConfigured,
} from '@gitroom/nestjs-libraries/openai/ai.keys';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import {
  NotificationService,
  NotificationType,
} from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { Integration, Post, State } from '@prisma/client';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { AuthTokenDetails } from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { timer } from '@gitroom/helpers/utils/timer';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { WebhooksService } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';
import { AutopostService } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.service';

@Injectable()
@Activity()
export class AutopostActivity {
  constructor(private _autoPostService: AutopostService) {}

  @ActivityMethod()
  async autoPost(id: string) {
    try {
      return await this._autoPostService.startAutopost(id);
    } catch (err) {
      // haSHtag: a workspace without its own AI key can't run an AI autopost.
      // Say so once and don't retry: the next hourly run tries again.
      if (err instanceof AiNotConfigured) {
        console.warn(`Autopost ${id} skipped: ${AI_OFF_MESSAGE}`);
        throw ApplicationFailure.nonRetryable(AI_OFF_MESSAGE, 'ai_not_configured');
      }
      throw err;
    }
  }
}
