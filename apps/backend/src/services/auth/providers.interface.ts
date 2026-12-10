import { HttpException, Injectable } from '@nestjs/common';

// haSHtag: a provider sign-in that can't finish (no or wrong state or binding
// cookie, an expired or used code): a 400 the sign-in page turns into
// "Sign-in expired, try again", never a 500 and never the provider's answer
export class SignInExpired extends HttpException {
  constructor() {
    super(
      {
        statusCode: 400,
        code: 'sign_in_expired',
        message: 'Sign-in expired, try again',
      },
      400
    );
  }
}

export abstract class AuthProviderAbstract {
  // haSHtag: the state cookie is always required for this provider, also with
  // a redirect_uri in the body (the mobile path) and with NOT_SECURED
  alwaysCheckState?: boolean;
  abstract generateLink(query?: any): Promise<string> | string;
  // state: the one of the sign-in that started it. binding: the secret of the
  // browser that started it (an httpOnly cookie that never appears in a URL),
  // PKCE providers find their code verifier with it
  abstract getToken(
    code: string,
    redirectUri?: string,
    state?: string,
    binding?: string
  ): Promise<string>;
  abstract getUser(
    providerToken: string
  ): Promise<{ email: string; id: string }> | false;
  async postRegistration(
    providerToken: string,
    orgId: string
  ): Promise<void> {}
}

export interface AuthProviderParams {
  provider: string;
}

export function AuthProvider(params: AuthProviderParams) {
  return function (target: any) {
    Injectable()(target);

    const existingMetadata =
      Reflect.getMetadata('auth-provider', AuthProviderAbstract) || [];

    existingMetadata.push({ target, provider: params.provider });

    Reflect.defineMetadata(
      'auth-provider',
      existingMetadata,
      AuthProviderAbstract
    );
  };
}
