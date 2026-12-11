import { getT } from '@gitroom/react/translation/get.translation.service.backend';

export const dynamic = 'force-dynamic';
import { ReactNode } from 'react';
import loadDynamic from 'next/dynamic';
import { AttributionComponent } from '@gitroom/frontend/components/auth/attribution.component';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';
import { Toaster } from '@gitroom/react/toaster/toaster';
// haSHtag: a plain LeftHandDev panel replaces upstream's marketing panel and
// testimonials; flat and square like the other LeftHandDev apps
import { HandMark } from '@gitroom/frontend/hashtag/hand.mark';
import { brand } from '@gitroom/frontend/hashtag/brand';
const ReturnUrlComponent = loadDynamic(() => import('./return.url.component'));
export default async function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  const t = await getT();

  return (
    <MantineWrapper>
      <Toaster />
      <div className="bg-newBgColor flex flex-1 min-h-screen w-screen text-newTextColor">
        <ReturnUrlComponent />
        <AttributionComponent />
        <div className="flex flex-col py-[40px] px-[20px] flex-1 lg:w-[600px] lg:flex-none bg-newBgColorInner border-e border-newBorder">
          <div className="w-full max-w-[440px] mx-auto justify-center gap-[20px] h-full flex flex-col">
            <LogoTextComponent />
            <div className="flex">{children}</div>
          </div>
        </div>
        <div className="hashtag-panel flex-1 hidden lg:flex flex-col justify-center px-[64px]">
          <div className="max-w-[460px] flex flex-col gap-[20px]">
            <HandMark size={72} className="hashtag-accent" />
            <h2 className="text-[40px] leading-[1.1] font-[600] tracking-[-0.02em]">
              {brand.name}
              <span className="block text-[20px] font-[500] mt-[8px] opacity-80">
                {t('hashtag_by', 'by')} {brand.owner}
              </span>
            </h2>
            <p className="text-[16px] leading-relaxed opacity-90 max-w-[40ch]">
              {t('hashtag_tagline', brand.tagline)}
            </p>
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
