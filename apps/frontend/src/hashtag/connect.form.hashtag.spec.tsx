// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { readFileSync } from 'fs';
import { join } from 'node:path';
import { cleanup, render, waitFor } from '@testing-library/react';
import {
  CONNECT_FORM,
  connectFormUrl,
  keepConnectForm,
  readConnectForm,
} from '@gitroom/frontend/hashtag/connect.form';

// haSHtag: a form-connected channel (Bluesky: handle and App Password) must
// reach the backend in the request body only, never in the page address
// (browser history, proxy logs). The real connect page is rendered; only its
// app hooks are stubbed.
const posted: { path: string; body: any }[] = [];
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push({ path, body: JSON.parse(String(init.body)) });
    return {
      status: 200,
      json: async () => ({ inBetweenSteps: false, id: 'integration-1' }),
      text: async () => '',
      headers: new Headers(),
    };
  },
}));
vi.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ extensionId: '', backendUrl: '' }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@gitroom/frontend/components/new-launch/providers/continue-provider/list', () => ({
  continueProviderList: {},
}));
vi.mock('@gitroom/frontend/components/settings/app.keys.component', () => ({
  PASTED_STATE: 'hashtag-pasted-state',
}));
vi.mock('@gitroom/frontend/components/layout/redirect', () => ({ Redirect: (): null => null }));
vi.mock('@gitroom/frontend/components/layout/top.tip', () => ({ ToolTip: (): null => null }));

const form = {
  service: 'https://bsky.social',
  identifier: 'lefthanddev.bsky.social',
  password: 'abcd-efgh-ijkl-mnop',
};
const base64 = Buffer.from(JSON.stringify(form)).toString('base64');

describe('a connect form never travels in the page address', () => {
  beforeEach(() => {
    sessionStorage.clear();
    posted.length = 0;
    push.mockClear();
  });
  afterEach(() => cleanup());

  it('the address carries only the state and code=stored; the form waits in this tab', () => {
    keepConnectForm('St4te', form);
    const url = connectFormUrl('bluesky', 'St4te', '&onboarding=true');
    expect(url).toBe('/integrations/social/bluesky?state=St4te&code=stored&onboarding=true');
    for (const secret of [form.password, base64, encodeURIComponent(base64)]) {
      expect(url).not.toContain(secret);
    }
    expect(readConnectForm('St4te')).toBe(base64);
  });

  it('the form is handed out only for the state it was kept for', () => {
    keepConnectForm('St4te', form);
    expect(readConnectForm('other')).toBe('');
    sessionStorage.setItem(CONNECT_FORM, 'not json');
    expect(readConnectForm('St4te')).toBe('');
  });

  it('the connect page POSTs the stored form for its state, then forgets it', async () => {
    keepConnectForm('St4te', form);
    const { ContinueIntegration } = await import('@gitroom/frontend/components/launches/continue.integration');
    render(
      React.createElement(ContinueIntegration, {
        provider: 'bluesky',
        searchParams: { state: 'St4te', code: 'stored' },
        logged: true,
      })
    );
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    expect(posted[0].path).toBe('/integrations/social-connect/bluesky');
    expect(posted[0].body).toMatchObject({ state: 'St4te', code: base64 });
    await waitFor(() => expect(sessionStorage.getItem(CONNECT_FORM)).toBeNull());
    await waitFor(() => expect(push).toHaveBeenCalled());
    for (const [path] of push.mock.calls) {
      expect(String(path)).not.toContain(base64);
      expect(String(path)).not.toContain(form.password);
    }
  });

  it('a stored form kept for another state is not sent', async () => {
    keepConnectForm('older', form);
    const { ContinueIntegration } = await import('@gitroom/frontend/components/launches/continue.integration');
    render(
      React.createElement(ContinueIntegration, {
        provider: 'bluesky',
        searchParams: { state: 'St4te', code: 'stored' },
        logged: true,
      })
    );
    await waitFor(() => expect(posted.length).toBeGreaterThan(0));
    expect(posted[0].body.code).toBe('');
  });

  it('no connect address in the frontend is built with a form or cookies in it', () => {
    const file = readFileSync(
      // vitest runs from the repo root (pnpm run test:hashtag)
      join(process.cwd(), 'apps/frontend/src/components/launches/add.provider.component.tsx'),
      'utf8'
    );
    // upstream's `...?state=${url}&code=${Buffer.from(JSON.stringify(...))...}`
    expect(file).not.toMatch(/code=\$\{\s*Buffer\.from/);
    expect(file.match(/keepConnectForm\(/g)?.length).toBe(2);
  });
});
