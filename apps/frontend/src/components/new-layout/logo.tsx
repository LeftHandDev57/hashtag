'use client';

// haSHtag: the LeftHandDev hand replaces the Postiz mark in the side rail
import { HandMark } from '@gitroom/frontend/hashtag/hand.mark';
import { brand } from '@gitroom/frontend/hashtag/brand';

export const Logo = () => {
  return (
    <HandMark
      size={44}
      title={brand.name}
      className="hashtag-accent mt-[8px] min-w-[44px] min-h-[44px]"
    />
  );
};
