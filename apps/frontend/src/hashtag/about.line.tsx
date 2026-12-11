// haSHtag: the version links to its exact source (AGPL-3.0 section 13), with
// the credit that haSHtag is a fork of Postiz
import React, { FC } from 'react';
import { brand } from '@gitroom/frontend/hashtag/brand';

export const AboutLine: FC<{ version?: string }> = ({ version }) => (
  <div className="flex flex-col gap-[2px] text-[12px] text-textItemBlur">
    {version ? (
      <a
        href={`${brand.source}/tree/${version}`}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:underline"
      >
        {version}
      </a>
    ) : null}
    <span>
      A fork of{' '}
      <a
        href={brand.upstream}
        target="_blank"
        rel="noopener noreferrer"
        className="underline"
      >
        Postiz
      </a>{' '}
      (AGPL-3.0)
    </span>
  </div>
);
