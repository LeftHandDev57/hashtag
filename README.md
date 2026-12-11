# haSHtag

haSHtag is LeftHandDev's social-media scheduler for the small businesses that publiSH hosts.
It is a fork of **[Postiz](https://github.com/gitroomhq/postiz-app)** by Gitroom. Nearly all of
the code here is theirs, and the original README is kept as [README.postiz.md](README.postiz.md).

## Licence

Postiz is licensed under the **GNU Affero General Public License v3.0**, and so is this fork
([LICENSE](LICENSE)). Anyone who uses haSHtag over a network can get its complete source here.

## Where the running service's source is

| Service | Source |
|---|---|
| https://hashtag.lefthanddev.com | Since 2026-12-11 17:45Z: **haSHtag `hashtag-v2.26.2-5`** ([tree](https://github.com/LeftHandDev57/hashtag/tree/hashtag-v2.26.2-5)), image `ghcr.io/lefthanddev57/hashtag:hashtag-v2.26.2-5@sha256:803f1621ef671a230d93541e381c12539f9abd7c0acd01cdfd10e75844908ff4`. Postiz v2.26.2 plus per-workspace app keys (milestone 1), PKCE sign-in (milestone 2), per-visitor rate limits behind Cloudflare, invites that join only the invited address to the inviting workspace, and the LeftHandDev look under the haSHtag name (milestone 5), now including flat onboarding buttons. Earlier: [`hashtag-v2.26.2-4`](https://github.com/LeftHandDev57/hashtag/tree/hashtag-v2.26.2-4) (`sha256:dce2db31…`, 2026-12-11 15:21Z to 17:45Z), [`hashtag-v2.26.2-3`](https://github.com/LeftHandDev57/hashtag/tree/hashtag-v2.26.2-3) (`sha256:d26b559a…`, 04:24Z to 15:21Z), [`hashtag-v2.26.2-2`](https://github.com/LeftHandDev57/hashtag/tree/hashtag-v2.26.2-2) (`sha256:8821d903…`, 02:18Z to 04:24Z), [`hashtag-v2.26.2-1`](https://github.com/LeftHandDev57/hashtag/tree/hashtag-v2.26.2-1) (`sha256:09ca54ca…`, 2026-12-10 to 2026-12-11). Before that: unchanged upstream Postiz v2.26.2. |

## Branches

- `hashtag` (default): upstream release tag + LeftHandDev's changes (`v2.26.2` plus milestones 1 to 3).
- `main`: upstream's `main`, untouched.

## What changes and why

Postiz reads each network's app keys (Meta, X, LinkedIn, Google, …) from environment variables, one set
per install. haSHtag lets **each workspace use its own app keys**, so every client posts through an app
they own. It also tightens sign-in for a self-hosted install that only signs people in with
LeftHandDev. Built so far: per-workspace Meta app keys and PKCE sign-in, running on hashtag.lefthanddev.com since 2026-12-10. The plan and what is built are in [docs/haSHtag/PLAN.md](docs/haSHtag/PLAN.md).

Changes are kept small and grouped so they can be offered back to Postiz.

## Security

Report problems in Postiz itself to Postiz (see [SECURITY.md](SECURITY.md)). Report problems that only
exist in haSHtag's changes to LeftHandDev through https://lefthanddev.com/contact.
