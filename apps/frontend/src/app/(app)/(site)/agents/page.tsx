import { brandTitle } from '@gitroom/frontend/hashtag/brand';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  title: brandTitle('Agent'),
  description: '',
};

export default async function Page() {
  return redirect('/agents/new');
}
