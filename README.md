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
| https://hashtag.lefthanddev.com | Today: **unchanged upstream Postiz v2.26.2** (tag `v2.26.2`, commit `4a398a4`, image `ghcr.io/gitroomhq/postiz-app:v2.26.2`). When a haSHtag build replaces it, this table will name the exact tag of this repository that it was built from. |

## Branches

- `hashtag` (default): upstream release tag + LeftHandDev's changes. Today it is `v2.26.2` plus this
  README and the plan.
- `main`: upstream's `main`, untouched.

## What changes and why

Postiz reads each network's app keys (Meta, X, LinkedIn, Google, …) from environment variables, one set
per install. haSHtag lets **each workspace use its own app keys**, so every client posts through an app
they own. It also tightens sign-in for a self-hosted install that only signs people in with
LeftHandDev. Nothing is built yet. The plan is in [docs/haSHtag/PLAN.md](docs/haSHtag/PLAN.md).

Changes are kept small and grouped so they can be offered back to Postiz.

## Security

Report problems in Postiz itself to Postiz (see [SECURITY.md](SECURITY.md)). Report problems that only
exist in haSHtag's changes to LeftHandDev through https://lefthanddev.com/contact.
