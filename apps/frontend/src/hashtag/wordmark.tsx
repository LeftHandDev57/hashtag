// haSHtag wordmark: the hand plus the name, two-tone like LeftHandCloud's
// (ink for the word, the accent for "SH", the LeftHandDev family mark).
import React, { FC } from 'react';
import { HandMark } from '@gitroom/frontend/hashtag/hand.mark';
import { brand } from '@gitroom/frontend/hashtag/brand';

export const Wordmark: FC<{ size?: number }> = ({ size = 28 }) => (
  <span
    className="hashtag-wordmark inline-flex items-center gap-[8px] font-[600] tracking-[-0.02em]"
    style={{ fontSize: Math.round(size * 0.78) }}
    aria-label={brand.name}
  >
    <HandMark size={size} className="hashtag-accent" />
    <span aria-hidden="true">
      ha<span className="hashtag-accent">SH</span>tag
    </span>
  </span>
);
