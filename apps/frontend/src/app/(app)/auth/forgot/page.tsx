import { brandTitle } from '@gitroom/frontend/hashtag/brand';
export const dynamic = 'force-dynamic';
import { Forgot } from '@gitroom/frontend/components/auth/forgot';
import { Metadata } from 'next';
export const metadata: Metadata = {
  title: brandTitle('Forgot Password'),
  description: '',
};
export default async function Auth() {
  return <Forgot />;
}
