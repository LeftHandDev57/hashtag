import { HttpException, Injectable } from '@nestjs/common';
import { Provider, User } from '@prisma/client';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { SignInExpired } from '@gitroom/backend/services/auth/providers.interface';
import dayjs from 'dayjs';
import { ForgotReturnPasswordDto } from '@gitroom/nestjs-libraries/dtos/auth/forgot-return.password.dto';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { NewsletterService } from '@gitroom/nestjs-libraries/newsletter/newsletter.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { isDisposableEmailDomain } from 'disposable-email-domains-js';
import { isFakeDomain } from 'fakefilter';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

// the only redirect that leads back to the mobile app (GET
// /auth/oauth-mobile-callback); none without a valid https backend URL
const mobileRedirectUri = () => {
  try {
    const backend = new URL(process.env.NEXT_PUBLIC_BACKEND_URL || '');
    if (backend.protocol !== 'https:') {
      return undefined;
    }
    return `${backend.origin}${backend.pathname.replace(
      /\/+$/,
      ''
    )}/auth/oauth-mobile-callback`;
  } catch (err) {
    return undefined;
  }
};

@Injectable()
export class AuthService {
  constructor(
    private _userService: UsersService,
    private _organizationService: OrganizationService,
    private _emailService: EmailService,
    private _providerManager: AuthProviderManager,
    private _attributionService: AttributionService,
    private _trackService: TrackService,
    private _paymentService: PaymentService
  ) {}

  // both packages ship their list and match subdomains of a listed domain
  private isDisposableEmail(email: string) {
    const domain = email.split('@').pop();
    return isDisposableEmailDomain(domain) || !!isFakeDomain(domain);
  }

  async canRegister(provider: string) {
    if (
      process.env.DISABLE_REGISTRATION !== 'true' ||
      provider === Provider.GENERIC
    ) {
      return true;
    }

    return (await this._organizationService.getCount()) === 0;
  }

  async routeAuth(
    provider: Provider,
    body: CreateOrgUserDto | LoginUserDto,
    ip: string,
    userAgent: string,
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string; email?: string },
    pixel?: ReturnType<TrackService['identify']>
  ) {
    if (provider === Provider.LOCAL) {
      if (process.env.DISALLOW_PLUS && body.email.includes('+')) {
        throw new Error('Email with plus sign is not allowed');
      }
      if (body instanceof CreateOrgUserDto) {
        body.email = body.email.toLowerCase();
        if (
          process.env.DISALLOW_DISPOSABLE_EMAILS === 'true' &&
          this.isDisposableEmail(body.email)
        ) {
          throw new Error('This email domain is not allowed');
        }
      }
      const user = await this._userService.getUserByEmail(body.email);
      if (body instanceof CreateOrgUserDto) {
        if (user) {
          throw new Error('Email already exists');
        }

        if (!(await this.canRegister(provider))) {
          throw new Error('Registration is disabled');
        }

        const create = await this._organizationService.createOrgAndUser(
          body,
          ip,
          userAgent
        );

        this._attributionService
          .lead(create.users[0].user, body.attribution)
          .catch((err) => {});

        this.trackRegistration(create.users[0].user, ip, userAgent, pixel);

        const addedOrg =
          addToOrg && typeof addToOrg !== 'boolean'
            ? await this._organizationService.acceptInvite(
                create.users[0].user,
                addToOrg
              )
            : false;

        const obj = { addedOrg, jwt: await this.jwt(create.users[0].user) };
        await this._emailService.sendEmailSync(
          body.email,
          'Activate your account',
          `Click <a href="${process.env.FRONTEND_URL}/auth/activate/${obj.jwt}">here</a> to activate your account`
        );
        return obj;
      }

      if (!user || !AuthChecker.comparePassword(body.password, user.password)) {
        throw new Error('Invalid user name or password');
      }

      // Existing user logging in with a valid team invite: join the inviting
      // org. Done BEFORE the activation gate on purpose, so a not-yet-activated
      // user still gets the membership recorded -- the same model as a brand-new
      // signup via invite, which is also added to the org while still
      // unactivated. Activation remains required to actually use it: the throw
      // below (and the auth middleware) keep an unactivated user out until they
      // verify their email.
      const addedOrg =
        addToOrg && typeof addToOrg !== 'boolean'
          ? await this._organizationService.acceptInvite(user, addToOrg)
          : false;

      if (!user.activated) {
        throw new Error('User is not activated');
      }

      return { addedOrg, jwt: await this.jwt(user) };
    }

    const { user, addedOrg } = await this.loginOrRegisterProvider(
      provider,
      body as CreateOrgUserDto,
      ip,
      userAgent,
      pixel,
      addToOrg && typeof addToOrg !== 'boolean' ? addToOrg : undefined
    );
    return { addedOrg, jwt: await this.jwt(user) };
  }

  public getOrgFromCookie(cookie?: string) {
    if (!cookie) {
      return false;
    }

    try {
      const getOrg: any = AuthChecker.verifyJWT(cookie);
      if (
        typeof getOrg.orgId !== 'string' ||
        typeof getOrg.id !== 'string' ||
        !['USER', 'ADMIN'].includes(getOrg.role) ||
        !getOrg.timeLimit ||
        dayjs(getOrg.timeLimit).isBefore(dayjs())
      ) {
        return false;
      }

      return getOrg as {
        email: string;
        role: 'USER' | 'ADMIN';
        orgId: string;
        id: string;
      };
    } catch (err) {
      return false;
    }
  }

  // haSHtag: a first sign-in that holds an invite for its own (verified)
  // address joins that workspace only: no workspace of its own and no
  // workspace name to type. An invite that can't be used (other address,
  // expired, already used, plan limit) falls back to an own workspace, so
  // nobody is left without one.
  private async loginOrRegisterProvider(
    provider: Provider,
    body: CreateOrgUserDto,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>,
    invite?: { orgId: string; role: 'USER' | 'ADMIN'; id: string; email?: string }
  ) {
    const providerInstance = this._providerManager.getProvider(provider);
    const providerToken = await this.loadProviderToken(
      provider,
      body.providerToken
    );
    const providerUser = await providerInstance.getUser(providerToken);

    if (!providerUser || !providerUser.id) {
      throw new Error('Invalid provider token');
    }
    const emailVerified = (providerUser as any).emailVerified !== false;

    const user = await this._userService.getUserByProvider(
      providerUser.id,
      provider
    );
    if (user) {
      const addedOrg = invite
        ? await this._organizationService.acceptInvite(user, invite, emailVerified)
        : false;
      await this._organizationService.ensureWorkspace(user.id);
      return { user, addedOrg };
    }

    if (
      process.env.DISALLOW_DISPOSABLE_EMAILS === 'true' &&
      this.isDisposableEmail((providerUser.email || '').toLowerCase())
    ) {
      throw new Error('This email domain is not allowed');
    }

    if (!(await this.canRegister(provider))) {
      throw new Error('Registration is disabled');
    }

    if (
      invite &&
      OrganizationService.inviteMatches(providerUser.email, invite, emailVerified)
    ) {
      const joined = await this._organizationService.createProviderUser(
        { email: providerUser.email, provider, providerId: providerUser.id },
        ip,
        userAgent
      );
      const addedOrg = await this._organizationService.acceptInvite(
        joined,
        invite,
        emailVerified
      );
      // not joined (used up, deleted, plan limit): a workspace of their own
      await this._organizationService.ensureWorkspace(
        joined.id,
        body.company || 'My workspace'
      );
      this.afterProviderRegistration(joined, providerUser.email, body, ip, userAgent, pixel);
      return { user: joined, addedOrg };
    }

    if (!body.company || body.company.trim().length < 3) {
      throw new HttpException('Enter a name for your workspace', 400);
    }

    const create = await this._organizationService.createOrgAndUser(
      {
        company: body.company,
        email: providerUser.email,
        password: '',
        provider,
        providerId: providerUser.id,
        datafast_visitor_id: body.datafast_visitor_id,
      },
      ip,
      userAgent
    );

    this.afterProviderRegistration(
      create.users[0].user,
      providerUser.email,
      body,
      ip,
      userAgent,
      pixel
    );

    try {
      if (providerInstance?.postRegistration) {
        await providerInstance.postRegistration(providerToken, create.id);
      }
    } catch (err) {
      // Don't fail registration if postRegistration fails
    }

    return { user: create.users[0].user, addedOrg: false as const };
  }

  private afterProviderRegistration(
    user: User,
    email: string,
    body: CreateOrgUserDto,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>
  ) {
    this._track('register', email, body.datafast_visitor_id).catch(() => {});
    this._attributionService.lead(user, body.attribution).catch(() => {});
    this.trackRegistration(user, ip, userAgent, pixel);
    NewsletterService.register(email).catch(() => {});
  }

  private async storeProviderToken(provider: string, token: string) {
    const id = makeSecureId(64);
    await ioRedis.set(`providerToken:${provider}:${id}`, token, 'EX', 3600);
    return id;
  }

  private async loadProviderToken(provider: string, id: string) {
    const token = await ioRedis.get(`providerToken:${provider}:${id}`);
    if (!token) {
      throw new Error('Invalid provider token');
    }

    return token;
  }

  private async _track(
    name: string,
    email: string,
    datafast_visitor_id: string
  ) {
    if (email && datafast_visitor_id && process.env.DATAFAST_API_KEY) {
      try {
        await fetch('https://datafa.st/api/v1/goals', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.DATAFAST_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            datafast_visitor_id: datafast_visitor_id,
            name: name,
            metadata: {
              email,
            },
          }),
        });
      } catch (err) {}
    }
  }

  // The web app's sign-up goes to the ads platforms from here, where the user
  // (and the email every platform matches with) exists, with the event id the
  // browser pixels get in the response
  private trackRegistration(
    user: User,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>
  ) {
    if (!pixel) {
      return;
    }

    this._trackService
      .track({
        eventId: pixel.uniqueId,
        event: TrackEnum.CompleteRegistration,
        ip,
        userAgent,
        user,
        identifiers: pixel.identifiers,
      })
      .catch((err) => {});
  }

  async forgot(email: string) {
    const user = await this._userService.getUserByEmail(email);
    if (!user || user.providerName !== Provider.LOCAL) {
      return false;
    }

    const resetValues = AuthChecker.signJWT(
      {
        id: user.id,
        type: 'forgot',
        expires: dayjs().add(20, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
      },
      // it carries the user id, so it is only good for as long as the link
      { expiresIn: '20m' }
    );

    await this._emailService.sendEmailSync(
      user.email,
      'Reset your password',
      `You have requested to reset your password. <br />Click <a href="${process.env.FRONTEND_URL}/auth/forgot/${resetValues}">here</a> to reset your password<br />The link will expire in 20 minutes`
    );
  }

  async sendDeletionLink(user: User) {
    const expires = dayjs().add(24, 'hours');
    const token = AuthChecker.signJWT(
      {
        id: user.id,
        type: 'delete-account',
        expires: expires.toISOString(),
      },
      { expiresIn: '24h' }
    );

    const format = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
        timeZoneName: 'short',
      }).format(expires.toDate());

    let validUntil: string;
    try {
      validUntil = format(user.timezoneName || 'UTC');
    } catch {
      // an unknown stored time zone name
      validUntil = format('UTC');
    }

    await this._emailService.sendEmailSync(
      user.email,
      'Confirm your account deletion',
      `You have asked us to delete your account (${user.email}).<br />To confirm, open <a href="${process.env.FRONTEND_URL}/delete-account/${token}">this link</a>, then click Delete Account.<br />This deletion link is valid until ${validUntil}. If it has expired, you can delete your account yourself from Settings in the app, or contact support for a new deletion link.<br />If you did not ask for this, you can ignore this email.`
    );
  }

  // Opened without signing in: the link itself is the proof, like a reset link
  async getDeletionLink(token: string) {
    let payload: { id?: string; type?: string; expires?: string };
    try {
      // still answered after the link expired
      payload = AuthChecker.verifyJWT(token, {
        ignoreExpiration: true,
      }) as typeof payload;
    } catch {
      return { deleted: false, valid: false };
    }

    if (payload?.type !== 'delete-account' || typeof payload.id !== 'string') {
      return { deleted: false, valid: false };
    }

    if (await this._userService.isAccountDeleted(payload.id)) {
      return { deleted: true, valid: false };
    }

    const user = await this._userService.getUserById(payload.id);
    if (
      !user ||
      !payload.expires ||
      dayjs(payload.expires).isBefore(dayjs())
    ) {
      return { deleted: false, valid: false };
    }

    return {
      deleted: false,
      valid: true,
      expires: payload.expires,
      email: user.email,
      providerName: user.providerName,
      ...(await this._userService.getDeleteAccountInfo(user.id)),
    };
  }

  async deleteAccountFromLink(token: string) {
    const link = await this.getDeletionLink(token);
    if (!link.valid) {
      throw new HttpException(
        'This deletion link has expired. You can delete your account yourself from Settings in the app, or contact support for a new deletion link.',
        400
      );
    }

    const { id } = AuthChecker.verifyJWT(token) as { id: string };
    await this.cancelBillingAndDeleteAccount(id);
  }

  async cancelBillingAndDeleteAccount(userId: string) {
    // Cancel billing before scrubbing the account — once the account is
    // deleted there is no way to retry a failed cancellation
    const ownedOrgs = await this._userService.getOrgsToDeleteForAccount(userId);

    for (const org of ownedOrgs) {
      try {
        await this._paymentService.cancelAllSubscriptions(org.id);
      } catch (err) {
        console.log(err);
        throw new HttpException(
          'Could not cancel your subscription, please try again or contact support',
          400
        );
      }
    }

    await this._userService.deleteAccount(userId);
  }

  async forgotReturn(body: ForgotReturnPasswordDto) {
    let user: { id: string; type: string; expires: string };
    try {
      user = AuthChecker.verifyJWT(body.token) as typeof user;
    } catch {
      // an expired (or forged) link
      return false;
    }

    // a session or an activation link is signed with the same secret
    if (
      user.type !== 'forgot' ||
      typeof user.id !== 'string' ||
      dayjs(user.expires).isBefore(dayjs())
    ) {
      return false;
    }

    // a link is used once: the reset it makes ends the links sent before it
    const getUser = await this._userService.getUserById(user.id);
    if (
      !getUser ||
      AuthChecker.issuedBefore(user, getUser.sessionsValidAfter)
    ) {
      return false;
    }

    return this._userService.updatePassword(user.id, body.password);
  }

  async activate(code: string, tracking: string) {
    let user: { id: string; activated: boolean; email: string };
    try {
      user = AuthChecker.verifyJWT(code) as typeof user;
    } catch {
      // a missing, expired or forged code: "cannot activate", not a 500
      return false;
    }

    if (
      user &&
      typeof user === 'object' &&
      typeof user.id === 'string' &&
      typeof user.email === 'string' &&
      !user.activated
    ) {
      const getUserAgain = await this._userService.getUserByEmail(user.email);
      if (!getUserAgain || getUserAgain.activated) {
        return false;
      }
      await this._userService.activateUser(user.id);
      user.activated = true;
      this._track('register', user.email, tracking).catch((err) => {});
      await NewsletterService.register(user.email);
      return this.jwt(user as any);
    }

    return false;
  }

  async resendActivationEmail(email: string) {
    const user = await this._userService.getUserByEmail(email);

    if (!user) {
      throw new Error('User not found');
    }

    if (user.activated) {
      throw new Error('Account is already activated');
    }

    const jwt = await this.jwt(user);

    await this._emailService.sendEmailSync(
      user.email,
      'Activate your account',
      `Click <a href="${process.env.FRONTEND_URL}/auth/activate/${jwt}">here</a> to activate your account`
    );

    return true;
  }

  oauthLink(provider: string, query?: any) {
    const providerInstance = this._providerManager.getProvider(provider);
    return providerInstance.generateLink(query);
  }

  async checkExists(
    provider: string,
    code: string,
    redirectUri?: string,
    state?: string,
    stateCookie?: string,
    bindingCookie?: string,
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string; email?: string }
  ): Promise<{
    jwt?: string;
    token?: string;
    addedOrg?: Awaited<ReturnType<OrganizationService['acceptInvite']>>;
    invite?: { status: 'join'; workspace: string } | { status: 'refused' } | undefined;
    inviteRefused?: boolean;
  }> {
    const providerInstance = this._providerManager.getProvider(provider);

    // the mobile app passes redirect_uri and keeps no cookies, the web flow
    // never passes it, so the state nonce is only enforced for the web flow.
    // haSHtag: the mobile path only runs for an install with a mobile app
    // (MOBILE_APP_SCHEME) and only for its exact callback, and never for a
    // provider that always checks the state (the install's own sign-in)
    const expectedMobile = mobileRedirectUri();
    const mobile =
      !providerInstance.alwaysCheckState &&
      !!process.env.MOBILE_APP_SCHEME &&
      !!expectedMobile &&
      !!redirectUri &&
      redirectUri === expectedMobile;
    if (
      (providerInstance.alwaysCheckState || !process.env.NOT_SECURED) &&
      !mobile &&
      (!state || state !== stateCookie)
    ) {
      throw new SignInExpired();
    }

    const token = await providerInstance.getToken(
      code,
      mobile ? redirectUri : undefined,
      state,
      bindingCookie
    );
    const user = !!token && (await providerInstance.getUser(token));
    if (!user || !user.id) {
      throw new SignInExpired();
    }
    const checkExists = await this._userService.getUserByProvider(
      user.id,
      provider as Provider
    );
    const emailVerified = (user as any).emailVerified !== false;
    const invite = addToOrg && typeof addToOrg !== 'boolean' ? addToOrg : undefined;
    if (checkExists) {
      // Existing user signing in via OAuth while holding a valid team invite.
      // This path bypasses routeAuth, so join the inviting org here too (OAuth
      // accounts are always activated, so there is no activation gate to clear).
      // haSHtag: only an invite for the user's own address joins, and a user
      // with no workspace left gets one.
      const addedOrg = invite
        ? await this._organizationService.acceptInvite(
            checkExists,
            invite,
            emailVerified
          )
        : false;
      await this._organizationService.ensureWorkspace(checkExists.id);
      return {
        jwt: await this.jwt(checkExists),
        addedOrg,
        // only for another address: an invite already used (a second
        // sign-in with the cookie still there) or a member already is no news
        ...(invite &&
        !OrganizationService.inviteMatches(user.email, invite, emailVerified)
          ? { inviteRefused: true }
          : {}),
      };
    }

    // haSHtag: the sign-up page shows "Join <workspace>" (no workspace name)
    // for an invite to this address, or why the invite can't be used
    return {
      token: await this.storeProviderToken(provider, token),
      ...(invite
        ? { invite: await this.inviteInfo(user.email, invite, emailVerified) }
        : {}),
    };
  }

  private async inviteInfo(
    email: string,
    invite: { orgId: string; email?: string },
    emailVerified: boolean
  ) {
    if (!OrganizationService.inviteMatches(email, invite, emailVerified)) {
      return { status: 'refused' as const };
    }
    // a deleted workspace: plain sign-up, nothing to join
    const org = await this._organizationService.activeOrg(invite.orgId);
    return org ? { status: 'join' as const, workspace: org.name } : undefined;
  }

  private async jwt(user: User) {
    if (user.password) {
      delete user.password;
    }

    // a user read back from a token (activation) still has its times, the
    // new token gets its own
    const { iat, exp, ...payload } = user as User & {
      iat?: number;
      exp?: number;
    };

    // as long as the auth cookie lives
    return AuthChecker.signJWT(payload, { expiresIn: '365d' });
  }
}
