// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';

// haSHtag: Settings > App keys shows LeftHandDev's shared Meta app as "set" or
// "not set" and nothing else. The real component is rendered over a stubbed
// fetch; the answer carries only the booleans the API sends.
let answer: any;
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async () => ({ ok: true, json: async () => answer }),
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string, values?: any) =>
    values ? fallback.replace(/\{\{(\w+)\}\}/g, (_m, k) => values[k]) : fallback,
}));
vi.mock('@gitroom/react/toaster/toaster', () => ({ useToaster: () => ({ show: vi.fn() }) }));
vi.mock('@gitroom/react/helpers/delete.dialog', () => ({ deleteDialog: vi.fn() }));
vi.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, loading: _l, secondary: _s, ...props }: any) => <button {...props}>{children}</button>,
}));
vi.mock('@gitroom/react/form/input', () => ({
  Input: ({ label, disableForm: _d, removeError: _r, ...props }: any) => (
    <label>
      {label}
      <input {...props} />
    </label>
  ),
}));

const available = [
  {
    id: 'facebook',
    name: 'Meta app (Facebook Pages and Instagram)',
    configId: true,
    providers: [{ identifier: 'facebook', name: 'Facebook Page', tokenPaste: true }],
  },
];

const show = async (data: any) => {
  answer = data;
  const { AppKeysComponent } = await import(
    '@gitroom/frontend/components/settings/app.keys.component'
  );
  // a fresh SWR cache per render, so each test sees its own answer
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AppKeysComponent />
    </SWRConfig>
  );
  return screen.findByTestId('shared-app-facebook');
};

describe('the shared app indicator', () => {
  afterEach(() => cleanup());

  it('says "set" and that channels connect through it', async () => {
    const line = await show({ available, saved: [], shared: { facebook: true } });
    expect(line.textContent).toContain("LeftHandDev's shared app: set");
    expect(line.textContent).toContain('Channels connect through it');
  });

  it("says the workspace's own keys win when they are saved", async () => {
    const line = await show({
      available,
      saved: [{ credentials: 'facebook', clientId: '2002', configId: '', secretEnd: '', updatedAt: '' }],
      shared: { facebook: true },
    });
    expect(line.textContent).toContain("own keys below are used instead");
  });

  it('says "not set" when there is none', async () => {
    const line = await show({ available, saved: [], shared: { facebook: false } });
    expect(line.textContent).toContain("LeftHandDev's shared app: not set");
  });
});
