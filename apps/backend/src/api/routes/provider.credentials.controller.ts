import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Param,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, User } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { ProviderCredentialService } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.service';
import { ProviderCredentialDto } from '@gitroom/nestjs-libraries/dtos/integrations/provider.credential.dto';

// haSHtag: a workspace's own network app keys. Only the admins of that
// workspace reach these routes (Sections.PROVIDER_KEYS), every read and write
// is scoped to the request's workspace, and no answer contains a secret.
@ApiTags('Provider credentials')
@Controller('/provider-credentials')
export class ProviderCredentialsController {
  constructor(
    private _providerCredentialService: ProviderCredentialService,
    private _integrationManager: IntegrationManager
  ) {}

  @Get('/')
  @CheckPolicies([AuthorizationActions.Read, Sections.PROVIDER_KEYS])
  async listCredentials(@GetOrgFromRequest() org: Organization) {
    return {
      available: this._integrationManager.getAppCredentialsList(),
      saved: await this._providerCredentialService.listCredentials(org.id),
      // LeftHandDev's shared app: set or not, nothing else
      shared: await this._providerCredentialService.sharedStatus(),
    };
  }

  @Put('/:credentials')
  @CheckPolicies([AuthorizationActions.Update, Sections.PROVIDER_KEYS])
  async saveCredentials(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('credentials') credentials: string,
    @Body() body: ProviderCredentialDto
  ) {
    this.checkCredentials(credentials);
    await this._providerCredentialService.saveCredentials(
      org.id,
      user.id,
      credentials,
      body
    );
    return { saved: true };
  }

  @Delete('/:credentials')
  @CheckPolicies([AuthorizationActions.Delete, Sections.PROVIDER_KEYS])
  async deleteCredentials(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('credentials') credentials: string
  ) {
    this.checkCredentials(credentials);
    await this._providerCredentialService.deleteCredentials(
      org.id,
      user.id,
      credentials
    );
    return { deleted: true };
  }

  private checkCredentials(credentials: string) {
    if (
      !this._integrationManager
        .getAppCredentialsList()
        .some((p) => p.id === credentials)
    ) {
      throw new HttpException('Unknown app keys', 404);
    }
  }
}
