import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, User } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { AiKeysService } from '@gitroom/nestjs-libraries/openai/ai.keys.service';

// haSHtag: Settings > AI. The workspace's own OpenAI key turns AI on for that
// workspace only. Like the app keys, only the workspace's admins reach these
// routes, and no answer contains the key or any part of it.
@ApiTags('AI key')
@Controller('/ai-key')
export class AiKeyController {
  constructor(private _aiKeys: AiKeysService) {}

  @Get('/')
  @CheckPolicies([AuthorizationActions.Read, Sections.PROVIDER_KEYS])
  async status(@GetOrgFromRequest() org: Organization) {
    return { set: await this._aiKeys.hasKey(org.id) };
  }

  @Put('/')
  @CheckPolicies([AuthorizationActions.Update, Sections.PROVIDER_KEYS])
  async save(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body('apiKey') apiKey: string
  ) {
    await this._aiKeys.saveKey(org.id, user.id, String(apiKey || ''));
    return { set: true };
  }

  @Delete('/')
  @CheckPolicies([AuthorizationActions.Delete, Sections.PROVIDER_KEYS])
  async clear(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User
  ) {
    await this._aiKeys.clearKey(org.id, user.id);
    return { set: false };
  }
}
