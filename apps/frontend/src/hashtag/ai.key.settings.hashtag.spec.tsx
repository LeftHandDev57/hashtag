// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';

// haSHtag: Settings > AI shows on or off and the usage notice. The server only
// ever answers { set }, and the page shows nothing more.
let answer: any;
const sent: any[] = [];
vi.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => async (path: string, init?: RequestInit) => {
    sent.push({ path, init });
    return { ok: true, json: async () => answer };
  },
}));
vi.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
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

const show = async (data: any) => {
  answer = data;
  const { AiKeyComponent } = await import('@gitroom/frontend/components/settings/ai.key.component');
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <AiKeyComponent />
    </SWRConfig>
  );
};

describe('Settings > AI', () => {
  afterEach(() => cleanup());

  it('says off, explains where content goes, and offers no remove button', async () => {
    await show({ set: false });
    expect((await screen.findByText(/AI features: off/)).textContent).toBe('AI features: off');
    expect(screen.getByTestId('ai-key-notice').textContent).toMatch(/goes to OpenAI under your own OpenAI account and its terms/);
    expect(screen.queryByText('Remove key')).toBeNull();
  });

  it('says on, keeps the field empty, and offers to remove the key', async () => {
    await show({ set: true });
    expect((await screen.findByText(/AI features: on/)).textContent).toBe('AI features: on');
    expect((screen.getByLabelText('OpenAI API key') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('OpenAI API key') as HTMLInputElement).type).toBe('password');
    expect(screen.getByText('Remove key')).toBeTruthy();
  });
});
