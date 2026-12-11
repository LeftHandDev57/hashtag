import { brandTitle } from '@gitroom/frontend/hashtag/brand';
export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { ReviewAskLink } from '@gitroom/frontend/components/launches/review.ask.link';

export const metadata: Metadata = {
  title: brandTitle('Review'),
  description: '',
};

export default async function Page(props: {
  params: Promise<{
    action: string;
  }>;
}) {
  const { action } = await props.params;
  return <ReviewAskLink action={action} />;
}
