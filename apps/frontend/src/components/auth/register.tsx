'use client';

import { FormProvider, SubmitHandler, useForm } from 'react-hook-form';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import Link from 'next/link';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { classValidatorResolver } from '@hookform/resolvers/class-validator';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { GithubProvider } from '@gitroom/frontend/components/auth/providers/github.provider';
import { useRouter, useSearchParams } from 'next/navigation';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import clsx from 'clsx';
import { GoogleProvider } from '@gitroom/frontend/components/auth/providers/google.provider';
import { AppleProvider } from '@gitroom/frontend/components/auth/providers/apple.provider';
import { OauthProvider } from '@gitroom/frontend/components/auth/providers/oauth.provider';
import { useFireEvents } from '@gitroom/helpers/utils/use.fire.events';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import {
  usePixelEvent,
  usePixelsEnabled,
} from '@gitroom/react/helpers/use.track';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { FarcasterProvider } from '@gitroom/frontend/components/auth/providers/farcaster.provider';
import dynamic from 'next/dynamic';
import { WalletUiProvider } from '@gitroom/frontend/components/auth/providers/placeholder/wallet.ui.provider';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import useCookie from 'react-use-cookie';
import { useAttribution } from '@gitroom/frontend/components/auth/attribution.component';
import { brand } from '@gitroom/frontend/hashtag/brand';
const WalletProvider = dynamic(
  () => import('@gitroom/frontend/components/auth/providers/wallet.provider'),
  {
    ssr: false,
    loading: () => <WalletUiProvider />,
  }
);
type Inputs = {
  email: string;
  password: string;
  company: string;
  providerToken: string;
  provider: string;
};
export function Register() {
  const t = useT();
  const getQuery = useSearchParams();
  const fetch = useFetch();
  const [provider] = useState(getQuery?.get('provider')?.toUpperCase());
  const [code, setCode] = useState(getQuery?.get('code') || '');
  const [state] = useState(getQuery?.get('state') || '');
  const [show, setShow] = useState(false);
  // haSHtag: an invite this sign-in can use ("Join <workspace>") or not
  const [invite, setInvite] = useState<InviteInfo | undefined>();
  const [inviteRefused, setInviteRefused] = useState(false);
  useEffect(() => {
    if (provider && code) {
      load();
      return;
    }
    // haSHtag: a provider without a code is no sign-in to finish (a signed-out
    // visit to /settings lands here as /auth?provider=GENERIC): go to the
    // sign-in page instead of spinning forever
    if (provider) {
      window.location.replace('/auth/login');
    }
  }, []);
  const load = useCallback(async () => {
    // haSHtag: an expired, reused or foreign sign-in (or one that can't reach
    // the server) goes back to the start with a short message instead of an
    // endless spinner
    const response = await fetch(
      `/auth/oauth/${provider?.toUpperCase() || 'LOCAL'}/exists`,
      {
        method: 'POST',
        body: JSON.stringify({
          code,
          state,
        }),
      }
    ).catch(() => undefined);
    if (!response?.ok) {
      window.location.assign('/auth/login?expired=1');
      return;
    }
    const answer = await response.json().catch((): null => null);
    if (!answer) {
      window.location.assign('/auth/login?expired=1');
      return;
    }
    const { token, invite: inviteInfo, inviteRefused: refused } = answer;
    if (refused) {
      // signed in, but the invite was for someone else: say so, then go on
      setInviteRefused(true);
      return;
    }
    if (inviteInfo) {
      setInvite(inviteInfo);
    }
    if (token) {
      setCode(token);
      setShow(true);
    }
  }, [provider, code]);
  if (!code && !provider) {
    return <RegisterAfter token="" provider="LOCAL" />;
  }
  if (inviteRefused) {
    return <InviteRefusedNotice />;
  }
  if (!show) {
    return <LoadingComponent />;
  }
  return (
    <RegisterAfter
      token={code}
      provider={provider?.toUpperCase() || 'LOCAL'}
      invite={invite}
    />
  );
}

type InviteInfo = { status: 'join'; workspace: string } | { status: 'refused' };

const inviteRefusedText =
  'This invite was sent to another email address, so it was not used.';

function InviteRefusedNotice() {
  const t = useT();
  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-red-400 text-[14px]">
        {t('invite_other_address', inviteRefusedText)}
      </div>
      <div>
        <Button type="button" onClick={() => window.location.assign('/')}>
          {t('continue', 'Continue')}
        </Button>
      </div>
    </div>
  );
}
function getHelpfulReasonForRegistrationFailure(httpCode: number) {
  switch (httpCode) {
    case 400:
      return 'Email already exists';
    case 404:
      return 'Your browser got a 404 when trying to contact the API, the most likely reasons for this are the NEXT_PUBLIC_BACKEND_URL is set incorrectly, or the backend is not running.';
  }
  return 'Unhandled error: ' + httpCode;
}
export function RegisterAfter({
  token,
  provider,
  invite,
}: {
  token: string;
  provider: string;
  invite?: InviteInfo;
}) {
  // the invite can stop working before the form is sent (used, expired):
  // then the server asks for a workspace name and the form shows the field
  const [joinFailed, setJoinFailed] = useState(false);
  const joining = invite?.status === 'join' && !joinFailed;
  const t = useT();
  const {
    isGeneral,
    genericOauth,
    neynarClientId,
    appleClientId,
    billingEnabled,
  } = useVariables();
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const fireEvents = useFireEvents();
  const pixelsEnabled = usePixelsEnabled();
  const pixelEvent = usePixelEvent();
  const [datafast_visitor_id] = useCookie('datafast_visitor_id');
  const getAttribution = useAttribution();
  const isAfterProvider = useMemo(() => {
    return !!token && !!provider;
  }, [token, provider]);
  const resolver = useMemo(() => {
    return classValidatorResolver(CreateOrgUserDto);
  }, []);
  const form = useForm<Inputs>({
    resolver,
    defaultValues: {
      providerToken: token,
      provider: provider,
    },
  });
  // haSHtag: read the errors here so a setError re-renders the form, also
  // for a field that only mounts with it (the workspace name after a failed
  // join); react-hook-form updates only what was read during render
  const { errors: formErrors } = form.formState;
  const fetchData = useFetch();
  const onSubmit: SubmitHandler<Inputs> = async (data) => {
    setLoading(true);
    await fetchData('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        ...data,
        datafast_visitor_id,
        attribution: getAttribution(),
        ...(pixelsEnabled ? { trackSignup: true } : {}),
      }),
    })
      .then(async (response) => {
        setLoading(false);
        if (response.status === 200) {
          fireEvents('register');
          // the server sent the sign-up to the ads platforms
          const { track } = await response.json().catch(() => ({}));
          if (track) {
            pixelEvent(TrackEnum.CompleteRegistration, undefined, track);
          }
          if (response.headers.get('activate') === 'true') {
            router.push('/auth/activate');
          } else {
            router.push('/auth/login');
          }
        } else {
          const message = await response.text();
          if (joining && response.status === 400) {
            setJoinFailed(true);
            form.setError('company', {
              message: `${t(
                'invite_no_longer_valid',
                'The invite can no longer be used.'
              )} ${message}`,
            });
            return;
          }
          form.setError('email', { message });
        }
      })
      .catch((e) => {
        form.setError('email', {
          message:
            'General error: ' +
            e.toString() +
            '. Please check your browser console.',
        });
      });
  };
  return (
    <FormProvider {...form}>
      <form className="flex-1 flex" onSubmit={form.handleSubmit(onSubmit)}>
        <div className="flex flex-col flex-1">
          <div>
            <h1 className="text-[40px] font-[500] -tracking-[0.8px] text-start cursor-pointer">
              {t('sign_up', 'Sign Up')}
            </h1>
          </div>
          <div className="text-[14px] mt-[32px] mb-[12px]">
            {t('continue_with', 'Continue With')}
          </div>
          <div className="flex flex-col text-[14px]">
            {!isAfterProvider &&
              (!isGeneral ? (
                <GithubProvider />
              ) : (
                <div className="gap-[8px] flex">
                  {genericOauth && isGeneral ? (
                    <OauthProvider />
                  ) : (
                    <GoogleProvider />
                  )}
                  {!!appleClientId && <AppleProvider />}
                  {!!neynarClientId && <FarcasterProvider />}
                  {billingEnabled && <WalletProvider />}
                </div>
              ))}
            {!isAfterProvider && (
              <div className="h-[20px] mb-[24px] mt-[24px] relative">
                <div className="absolute w-full h-[1px] bg-fifth top-[50%] -translate-y-[50%]" />
                <div
                  className={`absolute z-[1] justify-center items-center w-full start-0 -top-[4px] flex`}
                >
                  <div className="px-[16px]">{t('or', 'or')}</div>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-[12px]">
              <div className="text-textColor">
                {!isAfterProvider && (
                  <>
                    <Input
                      label="Email"
                      translationKey="label_email"
                      {...form.register('email')}
                      type="email"
                      placeholder={t('email_address', 'Email Address')}
                    />
                    <Input
                      label="Password"
                      translationKey="label_password"
                      {...form.register('password')}
                      autoComplete="off"
                      type="password"
                      placeholder={t('label_password', 'Password')}
                    />
                  </>
                )}
                {invite?.status === 'refused' && (
                  <div className="text-red-400 text-[14px] mb-[12px]">
                    {t(
                      'invite_other_address_create',
                      `${inviteRefusedText} You can create your own workspace instead.`
                    )}
                  </div>
                )}
                {joining ? (
                  <div className="text-[14px]">
                    {t('join_workspace_named', 'You are joining the workspace')}{' '}
                    <strong>{invite.workspace}</strong>
                  </div>
                ) : (
                  <Input
                    label="Company"
                    translationKey="label_company"
                    {...form.register('company')}
                    autoComplete="off"
                    type="text"
                    placeholder={t('label_company', 'Company')}
                  />
                )}
              </div>
              <div className={clsx('text-[12px]')}>
                {t(
                  'by_registering_you_agree_to_our',
                  'By registering you agree to our'
                )}
                &nbsp;
                <a
                  href={brand.terms}
                  className="underline hover:font-bold"
                  rel="nofollow"
                >
                  {t('terms_of_service', 'Terms of Service')}
                </a>
                &nbsp;
                {t('and', 'and')}&nbsp;
                <a
                  href={brand.privacy}
                  rel="nofollow"
                  className="underline hover:font-bold"
                >
                  {t('privacy_policy', 'Privacy Policy')}
                </a>
                &nbsp;
              </div>
              <div className="text-center mt-6">
                <div className="w-full flex">
                  <Button
                    type="submit"
                    className="flex-1 rounded-[10px] !h-[52px]"
                    loading={loading}
                  >
                    {joining
                      ? t('join_workspace', 'Join workspace')
                      : t('create_account', 'Create Account')}
                  </Button>
                </div>
                <p className="mt-4 text-sm">
                  {t('already_have_an_account', 'Already Have An Account?')}
                  &nbsp;
                  <Link
                    href="/auth/login"
                    className="underline  cursor-pointer"
                  >
                    {t('sign_in', 'Sign In')}
                  </Link>
                </p>
              </div>
            </div>
          </div>
        </div>
      </form>
    </FormProvider>
  );
}
