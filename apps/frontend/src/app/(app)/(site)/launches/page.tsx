import { brandTitle } from '@gitroom/frontend/hashtag/brand';
export const dynamic = 'force-dynamic';
import { LaunchesComponent } from '@gitroom/frontend/components/launches/launches.component';
import { Metadata } from 'next';
export const metadata: Metadata = {
  title: brandTitle('Calendar'),
  description: '',
};
export default async function Index() {
  return <LaunchesComponent />;
}
