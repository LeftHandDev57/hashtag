// haSHtag: everything that names or links the product, in one place, so an
// upstream merge only has to keep the call sites. The AGPL notice that this
// is a fork of Postiz stays in the README, the image labels and Settings.
export const brand = {
  name: 'haSHtag',
  owner: 'LeftHandDev',
  tagline: 'Plan and publish posts for every LeftHandDev site.',
  terms: 'https://lefthanddev.com/terms',
  privacy: 'https://lefthanddev.com/privacy',
  source: 'https://github.com/LeftHandDev57/hashtag',
  upstream: 'https://github.com/gitroomhq/postiz-app',
} as const;

// page titles: "Calendar · haSHtag"
export const brandTitle = (page?: string) =>
  page ? `${page} · ${brand.name}` : brand.name;
