import {
  AuthProvider,
  AuthProviderAbstract,
  SignInExpired,
} from '@gitroom/backend/services/auth/providers.interface';
import { createHash, randomBytes } from 'crypto';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

// the code verifier of a sign-in, as long as its cookies (10 minutes), under
// a hash of the browser's binding secret: the state is in the redirect URL,
// the binding never is
const PKCE_SECONDS = 600;
const pkceKey = (binding: string) =>
  `pkce:GENERIC:${createHash('sha256').update(binding).digest('hex')}`;

@AuthProvider({ provider: 'GENERIC' })
export class OauthProvider extends AuthProviderAbstract {
  // haSHtag: the sign-in of this install, never via the mobile path
  override alwaysCheckState = true;

  private getConfig() {
    const {
      POSTIZ_OAUTH_AUTH_URL,
      POSTIZ_OAUTH_CLIENT_ID,
      POSTIZ_OAUTH_CLIENT_SECRET,
      POSTIZ_OAUTH_TOKEN_URL,
      POSTIZ_OAUTH_USERINFO_URL,
      FRONTEND_URL,
    } = process.env;

    if (
      !POSTIZ_OAUTH_USERINFO_URL ||
      !POSTIZ_OAUTH_TOKEN_URL ||
      !POSTIZ_OAUTH_CLIENT_ID ||
      !POSTIZ_OAUTH_CLIENT_SECRET ||
      !POSTIZ_OAUTH_AUTH_URL ||
      !FRONTEND_URL
    ) {
      throw new Error('POSTIZ_OAUTH environment variables are not set');
    }

    return {
      authUrl: POSTIZ_OAUTH_AUTH_URL,
      clientId: POSTIZ_OAUTH_CLIENT_ID,
      clientSecret: POSTIZ_OAUTH_CLIENT_SECRET,
      tokenUrl: POSTIZ_OAUTH_TOKEN_URL,
      userInfoUrl: POSTIZ_OAUTH_USERINFO_URL,
      frontendUrl: FRONTEND_URL,
    };
  }

  // haSHtag: the identity provider gets a PKCE S256 challenge; the verifier
  // waits in Redis under the sign-in's state, for as long as the state cookie
  // lives, and is used once
  async generateLink(query?: {
    state?: string;
    binding?: string;
  }): Promise<string> {
    const { authUrl, clientId, frontendUrl } = this.getConfig();
    const state = query?.state;
    const binding = query?.binding;
    if (!state || !binding) {
      throw new Error('Missing state');
    }

    const verifier = randomBytes(64).toString('base64url');
    const stored = await ioRedis.set(
      pkceKey(binding),
      JSON.stringify({ verifier, state }),
      'EX',
      PKCE_SECONDS,
      'NX'
    );
    if (stored !== 'OK') {
      throw new SignInExpired();
    }

    const params = new URLSearchParams({
      client_id: clientId,
      scope: 'openid profile email',
      response_type: 'code',
      state,
      redirect_uri: `${frontendUrl}/settings`,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });

    return `${authUrl}?${params.toString()}`;
  }

  // Only the browser that started the sign-in (binding cookie) can exchange a
  // code, and only once: someone who only saw the redirect URL (code and
  // state) has no verifier to send
  async getToken(
    code: string,
    _redirectUri?: string,
    state?: string,
    binding?: string
  ): Promise<string> {
    const { tokenUrl, clientId, clientSecret, frontendUrl } = this.getConfig();
    const stored = binding ? await ioRedis.getdel(pkceKey(binding)) : null;
    let pending: { verifier?: string; state?: string } = {};
    try {
      pending = stored ? JSON.parse(stored) : {};
    } catch (err) {
      pending = {};
    }
    if (!pending.verifier || !state || pending.state !== state) {
      throw new SignInExpired();
    }

    const response = await fetch(`${tokenUrl}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: `${frontendUrl}/settings`,
        code_verifier: pending.verifier,
      }),
    });

    if (!response.ok) {
      // the status and the error code only, never the identity provider's text
      const { error } = await response.json().catch(() => ({}));
      console.log(
        `OIDC token request failed: ${response.status} ${
          typeof error === 'string' ? error.replace(/[^\w.-]/g, '').slice(0, 64) : ''
        }`
      );
      throw new SignInExpired();
    }

    const { access_token } = await response.json();
    return access_token;
  }

  async getUser(
    access_token: string
  ): Promise<{ email: string; id: string; emailVerified: boolean }> {
    const { userInfoUrl } = this.getConfig();
    const response = await fetch(`${userInfoUrl}`, {
      headers: {
        Authorization: `Bearer ${access_token}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`User info request failed: ${error}`);
    }

    const { email, sub: id, email_verified } = await response.json();
    // haSHtag: invites match the address only when the provider vouches for it
    return { email, id, emailVerified: email_verified === true };
  }
}
