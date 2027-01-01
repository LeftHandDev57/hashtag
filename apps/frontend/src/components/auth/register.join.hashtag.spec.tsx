// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// haSHtag: the sign-up form when the invite stops working between the
// "Join workspace" screen and the submit: the server answers 400 and the form
// must show the workspace-name field WITH the reason (the real component; only
// its app hooks and providers are stubbed)
const answer = { status: 400, text: 'Enter a name for your workspace', body: {} as object };
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({
    ok: answer.status < 400,
    status: answer.status,
    text: async () => answer.text,
    json: async () => answer.body,
    headers: new Headers(),
  }),
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ isGeneral: true, genericOauth: true, billingEnabled: false }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => search }));
vi.mock('next/dynamic', () => ({ default: (): (() => null) => (): null => null }));
vi.mock('next/link', () => ({ default: (p: any) => React.createElement('a', p, p.children) }));
vi.mock('react-use-cookie', () => ({ default: () => [''] }));
vi.mock('@gitroom/helpers/utils/use.fire.events', () => ({ useFireEvents: (): (() => void) => () => undefined }));
vi.mock('@gitroom/frontend/components/auth/attribution.component', () => ({ useAttribution: (): (() => void) => () => undefined }));
vi.mock('@gitroom/frontend/components/layout/loading', () => ({ LoadingComponent: (): null => null }));
vi.mock('@gitroom/frontend/components/auth/providers/github.provider', () => ({ GithubProvider: (): null => null }));
vi.mock('@gitroom/frontend/components/auth/providers/google.provider', () => ({ GoogleProvider: (): null => null }));
vi.mock('@gitroom/frontend/components/auth/providers/apple.provider', () => ({ AppleProvider: (): null => null }));
vi.mock('@gitroom/frontend/components/auth/providers/oauth.provider', () => ({ OauthProvider: (): null => null }));
vi.mock('@gitroom/frontend/components/auth/providers/farcaster.provider', () => ({ FarcasterProvider: (): null => null }));
vi.mock('@gitroom/frontend/components/auth/providers/placeholder/wallet.ui.provider', () => ({ WalletUiProvider: (): null => null }));

describe('sign-up after a provider sign-in with an invite', () => {
  afterEach(() => cleanup());

  it('join mode: no workspace field; a refused join shows the field with the reason', async () => {
    const { RegisterAfter } = await import('@gitroom/frontend/components/auth/register');
    render(
      React.createElement(RegisterAfter, {
        token: 'provider-token',
        provider: 'GENERIC',
        invite: { status: 'join', workspace: 'LeftHandDev' },
      })
    );
    expect(screen.getByText('LeftHandDev')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Company')).toBeNull();

    fireEvent.click(screen.getByText('Join workspace'));

    await waitFor(() => expect(screen.getByPlaceholderText('Company')).toBeTruthy());
    await waitFor(() =>
      expect(screen.getByText(/The invite can no longer be used\. Enter a name for your workspace/)).toBeTruthy()
    );
  });
});

describe('the sign-up page with a provider but no code', () => {
  afterEach(() => cleanup());

  it('a signed-out visit to /settings (/auth?provider=GENERIC) goes to the sign-in page, not a spinner', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace, assign: vi.fn() });
    search = new URLSearchParams('provider=GENERIC');
    const { Register } = await import('@gitroom/frontend/components/auth/register');
    render(React.createElement(Register));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/login'));
    vi.unstubAllGlobals();
  });

  it('with a code it finishes the sign-in as before', async () => {
    const replace = vi.fn();
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace, assign });
    answer.status = 200;
    answer.body = { token: 'provider-token' };
    search = new URLSearchParams('provider=GENERIC&code=c1&state=s1');
    const { Register } = await import('@gitroom/frontend/components/auth/register');
    render(React.createElement(Register));
    await waitFor(() => expect(screen.getByPlaceholderText('Company')).toBeTruthy());
    expect(replace).not.toHaveBeenCalledWith('/auth/login');
    expect(assign).not.toHaveBeenCalled();
    answer.status = 400;
    answer.body = {};
    vi.unstubAllGlobals();
    search = new URLSearchParams();
  });
});
