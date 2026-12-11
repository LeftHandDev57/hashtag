import { brandTitle } from '@gitroom/frontend/hashtag/brand';
export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { AfterActivate } from '@gitroom/frontend/components/auth/after.activate';
export const metadata: Metadata = {
  title: brandTitle('Activate your account'),
  description: '',
};
export default async function Auth() {
  return <AfterActivate />;
}
