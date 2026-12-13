'use client';

import React, { FC, useCallback, useEffect, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';

// haSHtag: the workspace's own developer apps (Settings > App keys). Only the
// workspace's admins see this tab; the server never sends a secret back.

interface AvailableKeys {
  id: string;
  name: string;
  configId: boolean;
  providers: { identifier: string; name: string; tokenPaste: boolean }[];
}

interface SavedKeys {
  credentials: string;
  clientId: string;
  configId: string;
  secretEnd: string;
  updatedAt: string;
}

interface AppKeysResponse {
  available: AvailableKeys[];
  saved: SavedKeys[];
  // LeftHandDev's shared app per network: set or not, never a value
  shared?: Record<string, boolean>;
}

export const PASTED_STATE = 'hashtag-pasted-state';

export const useAppKeys = () => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await fetch('/provider-credentials')).json();
  }, []);

  return useSWR<AppKeysResponse>('provider-credentials', load, {
    revalidateOnFocus: false,
  });
};

const errorOf = async (response: Response, fallback: string) => {
  const body = await response.json().catch(() => ({}));
  return typeof body?.message === 'string'
    ? body.message
    : Array.isArray(body?.message)
    ? body.message.join(', ')
    : fallback;
};

const AppKeysBox: FC<{
  available: AvailableKeys;
  saved?: SavedKeys;
  shared?: boolean;
  onChange: () => void;
}> = ({ available, saved, shared, onChange }) => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const [clientId, setClientId] = useState(saved?.clientId || '');
  const [clientSecret, setClientSecret] = useState('');
  const [configId, setConfigId] = useState(saved?.configId || '');
  const [busy, setBusy] = useState(false);
  const tokenProviders = available.providers.filter((p) => p.tokenPaste);
  const [tokenProvider, setTokenProvider] = useState(
    tokenProviders[0]?.identifier || ''
  );
  const [token, setToken] = useState('');

  useEffect(() => {
    setClientId(saved?.clientId || '');
    setConfigId(saved?.configId || '');
  }, [saved?.clientId, saved?.configId]);

  const save = useCallback(async () => {
    setBusy(true);
    const response = await fetch(`/provider-credentials/${available.id}`, {
      method: 'PUT',
      body: JSON.stringify({ clientId, clientSecret, configId }),
    });
    setBusy(false);
    if (!response.ok) {
      toaster.show(
        await errorOf(response, t('app_keys_not_saved', 'The app keys were not saved')),
        'warning'
      );
      return;
    }
    setClientSecret('');
    toaster.show(t('app_keys_saved', 'App keys saved'), 'success');
    onChange();
  }, [available.id, clientId, clientSecret, configId]);

  const remove = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'app_keys_remove_question',
          'Remove these app keys? Channels connected with this app stop working until new keys are added.'
        )
      ))
    ) {
      return;
    }
    await fetch(`/provider-credentials/${available.id}`, { method: 'DELETE' });
    setClientId('');
    setConfigId('');
    toaster.show(t('app_keys_removed', 'App keys removed'), 'success');
    onChange();
  }, [available.id]);

  const connect = useCallback(async () => {
    setBusy(true);
    const response = await fetch(
      `/integrations/social/${tokenProvider}/token`,
      { method: 'POST', body: JSON.stringify({ token: token.trim() }) }
    );
    if (!response.ok) {
      setBusy(false);
      toaster.show(
        await errorOf(response, t('token_not_accepted', 'The token was not accepted')),
        'warning'
      );
      return;
    }
    const { state } = await response.json();
    setToken('');
    // the regular connect page checks the token and saves the channel; its
    // one-time state goes through this tab's storage, never the address
    try {
      sessionStorage.setItem(PASTED_STATE, state);
    } catch {
      setBusy(false);
      toaster.show(
        t('token_not_accepted', 'The token was not accepted'),
        'warning'
      );
      return;
    }
    window.location.assign(`/integrations/social/${tokenProvider}?code=pasted`);
  }, [tokenProvider, token]);

  return (
    <div
      className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px] flex flex-col gap-[16px]"
      // the settings popup is one <form>: Enter in a field here must not
      // submit (and close) the profile form around it
      onKeyDown={(e) => {
        if (
          e.key === 'Enter' &&
          (e.target as HTMLElement).tagName === 'INPUT'
        ) {
          e.preventDefault();
        }
      }}
    >
      <div className="flex flex-col gap-[4px]">
        <div className="text-[14px]">{available.name}</div>
        <div className="text-[12px] text-customColor18">
          {t('app_keys_used_by', 'Used by')}:{' '}
          {available.providers.map((p) => p.name.replace('\n', ' ')).join(', ')}
        </div>
        {shared !== undefined && (
          <div
            className="text-[12px] text-customColor18"
            data-testid={`shared-app-${available.id}`}
          >
            {t('shared_app', "LeftHandDev's shared app")}:{' '}
            {shared ? t('shared_app_set', 'set') : t('shared_app_not_set', 'not set')}
            {'. '}
            {saved
              ? t(
                  'shared_app_overridden',
                  "This workspace's own keys below are used instead."
                )
              : shared
              ? t(
                  'shared_app_in_use',
                  'Channels connect through it. Keys saved below would replace it for this workspace.'
                )
              : ''}
          </div>
        )}
      </div>

      <Input
        disableForm={true}
        removeError={true}
        label={t('app_id', 'App ID')}
        name={`app-keys-${available.id}-client-id`}
        value={clientId}
        autoComplete="off"
        onChange={(e) => setClientId(e.target.value)}
      />
      <Input
        disableForm={true}
        removeError={true}
        type="password"
        label={t('app_secret', 'App secret')}
        name={`app-keys-${available.id}-client-secret`}
        value={clientSecret}
        autoComplete="new-password"
        placeholder={
          saved?.secretEnd
            ? t('app_secret_saved', 'Saved, ends with {{end}}. Leave empty to keep it.', { end: saved.secretEnd })
            : saved
            ? t('app_secret_saved_short', 'Saved. Leave empty to keep it.')
            : ''
        }
        onChange={(e) => setClientSecret(e.target.value)}
      />
      {available.configId && (
        <Input
          disableForm={true}
          removeError={true}
          label={t(
            'login_configuration_id',
            'Login for Business configuration ID (optional)'
          )}
          name={`app-keys-${available.id}-config-id`}
          value={configId}
          autoComplete="off"
          onChange={(e) => setConfigId(e.target.value)}
        />
      )}
      <div className="flex gap-[8px]">
        <Button
          type="button"
          loading={busy}
          disabled={!clientId || (!saved && !clientSecret)}
          onClick={save}
        >
          {t('save', 'Save')}
        </Button>
        {!!saved && (
          <Button type="button" secondary={true} onClick={remove}>
            {t('remove', 'Remove')}
          </Button>
        )}
      </div>

      {!!saved && tokenProviders.length > 0 && (
        <div className="flex flex-col gap-[8px] border-t border-fifth pt-[16px]">
          <div className="text-[14px]">
            {t('connect_with_token', 'Connect a channel with a token')}
          </div>
          <div className="text-[12px] text-customColor18">
            {t(
              'connect_with_token_description',
              'Paste a system-user token made with this app. It is checked against this app and stored encrypted.'
            )}
          </div>
          <select
            className="bg-newBgColorInner h-[42px] border-newTableBorder border rounded-[8px] text-textColor px-[16px] text-[14px] outline-none"
            value={tokenProvider}
            onChange={(e) => setTokenProvider(e.target.value)}
          >
            {tokenProviders.map((p) => (
              <option key={p.identifier} value={p.identifier}>
                {p.name.replace('\n', ' ')}
              </option>
            ))}
          </select>
          <textarea
            className="bg-newBgColorInner min-h-[80px] border-newTableBorder border rounded-[8px] text-textColor p-[16px] text-[14px] outline-none"
            value={token}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('paste_token', 'Paste the token here')}
            onChange={(e) => setToken(e.target.value)}
          />
          <div>
            <Button
              type="button"
              loading={busy}
              disabled={token.trim().length < 20 || !tokenProvider}
              onClick={connect}
            >
              {t('connect', 'Connect')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export const AppKeysComponent = () => {
  const t = useT();
  const { data, isLoading, mutate } = useAppKeys();

  if (isLoading || !data) {
    return (
      <div className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px]">
        <div className="animate-pulse">{t('loading', 'Loading...')}</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="text-[12px] text-customColor18">
        {t(
          'app_keys_description',
          "This workspace posts through developer apps. Keys saved here are this workspace's own and are never shared with other workspaces; for Facebook and Instagram, LeftHandDev's shared app is used when none are saved."
        )}
      </div>
      {data.available.map((available) => (
        <AppKeysBox
          key={available.id}
          available={available}
          saved={data.saved.find((s) => s.credentials === available.id)}
          shared={data.shared?.[available.id]}
          onChange={() => mutate()}
        />
      ))}
    </div>
  );
};
