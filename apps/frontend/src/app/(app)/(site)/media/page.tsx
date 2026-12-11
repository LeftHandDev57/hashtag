import { brandTitle } from '@gitroom/frontend/hashtag/brand';
import { MediaLayoutComponent } from '@gitroom/frontend/components/new-layout/layout.media.component';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: brandTitle('Media'),
  description: '',
};

export default async function Page() {
  return <MediaLayoutComponent />
}
