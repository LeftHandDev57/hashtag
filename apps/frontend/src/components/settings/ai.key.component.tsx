'use client';

import React, { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';

// haSHtag: Settings > AI. AI is off until a workspace admin saves the
// workspace's own OpenAI key. The key is write-only: the server only ever
// says whether one is set.
const errorOf = async (response: Response, fallback: string) => {
  const body = await response.json().catch(() => ({}));
  return typeof body?.message === 'string' ? body.message : fallback;
};

export const AiKeyComponent: FC<{ onChange?: () => void }> = ({ onChange }) => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => (await fetch('/ai-key')).json(), []);
  const { data, mutate } = useSWR<{ set: boolean }>('ai-key', load, {
    revalidateOnFocus: false,
  });

  const changed = useCallback(async () => {
    await mutate();
    onChange?.();
  }, [mutate, onChange]);

  const save = useCallback(async () => {
    setBusy(true);
    const response = await fetch('/ai-key', {
      method: 'PUT',
      body: JSON.stringify({ apiKey }),
    });
    setBusy(false);
    if (!response.ok) {
      toaster.show(
        await errorOf(response, t('ai_key_not_saved', 'The AI key was not saved')),
        'warning'
      );
      return;
    }
    setApiKey('');
    toaster.show(t('ai_key_saved', 'AI is on for this workspace'), 'success');
    await changed();
  }, [apiKey, changed]);

  const clear = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'ai_key_clear_question',
          'Remove the OpenAI key? AI turns off for this workspace.'
        )
      ))
    ) {
      return;
    }
    await fetch('/ai-key', { method: 'DELETE' });
    toaster.show(t('ai_key_cleared', 'AI is off for this workspace'), 'success');
    await changed();
  }, [changed]);

  return (
    <div
      className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px] flex flex-col gap-[16px]"
      // the settings popup is one <form>: Enter here must not submit it
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      <div className="flex flex-col gap-[4px]">
        <div className="text-[14px]" data-testid="ai-key-status">
          {t('ai_features', 'AI features')}:{' '}
          {data?.set ? t('ai_on', 'on') : t('ai_off', 'off')}
        </div>
        <div className="text-[12px] text-customColor18" data-testid="ai-key-notice">
          {t(
            'ai_key_notice',
            "AI is off unless this workspace adds its own OpenAI key. When it is on, what you send to the assistant and the AI tools (your messages, post text, channel names and analytics the assistant reads) goes to OpenAI under your own OpenAI account and its terms. LeftHandDev never sees or uses your key for anything else, and it is never shared with other workspaces."
          )}
        </div>
      </div>
      <Input
        disableForm={true}
        removeError={true}
        type="password"
        label={t('openai_api_key', 'OpenAI API key')}
        name="ai-key-api-key"
        value={apiKey}
        autoComplete="new-password"
        placeholder={
          data?.set
            ? t('ai_key_saved_placeholder', 'Saved. Enter a new key to replace it.')
            : 'sk-...'
        }
        onChange={(e) => setApiKey(e.target.value)}
      />
      <div className="flex gap-[8px]">
        <Button type="button" loading={busy} disabled={!apiKey.trim()} onClick={save}>
          {t('save', 'Save')}
        </Button>
        {!!data?.set && (
          <Button type="button" secondary={true} onClick={clear}>
            {t('ai_key_clear', 'Remove key')}
          </Button>
        )}
      </div>
    </div>
  );
};
