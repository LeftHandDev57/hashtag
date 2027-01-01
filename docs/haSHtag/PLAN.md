# haSHtag fork plan (draft, 2026-12-10)

Status: **plan only, no code.** Base: Postiz `v2.26.2` (`4a398a4`). Each build step and each deploy
needs the owner's yes. File references are to that tag.

## 0. Why fork
- Each small business should post through **its own** developer apps: their Meta app, their X
  account, and so on.
- Postiz reads app keys from environment variables, **one set per install**
  (`process.env.FACEBOOK_APP_ID` and similar). Of 36 social providers, 28 read keys this way, about
  150 reads in all (`libraries/nestjs-libraries/src/integrations/social/*.provider.ts`).
- One install per client would cost about 1.3–1.8 GiB of memory each, measured on the first install.
  That doesn't scale, so the keys have to move into the workspace.
- The first install also found three gaps to close:
  - generic OIDC sign-in has no PKCE;
  - one sign-in path skips the `state` check;
  - Meta's new-style apps can't be connected by unmodified Postiz.

Rules for every change:
- keep the diff small and in a few places, so a rebase per upstream release stays cheap;
- add tests next to each change;
- write each change so it could be offered upstream.

## 1. Per-workspace app keys (the key resolver)

### Data
New Prisma model, with an additive migration only:

```
model ProviderCredential {
  id             String   @id @default(cuid())
  organizationId String
  provider       String   // provider identifier, e.g. "instagram", "facebook", "x"
  clientId       String   // public part (app id / client id)
  clientSecret   String   // ENCRYPTED, enc:v1:… via the existing EncryptionService
  extra          String?  // ENCRYPTED JSON: e.g. Meta config_id, a pasted system-user token
  updatedById    String
  updatedAt      DateTime @updatedAt
  createdAt      DateTime @default(now())
  organization   Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  @@unique([organizationId, provider])
}
```

- Secrets reuse Postiz 2.26's `EncryptionService` (AES-256-GCM, `ENCRYPTION_PROVIDER` /
  `ENCRYPTION_KEY`), the same way channel tokens are encrypted today
  (`libraries/nestjs-libraries/src/services/encryption.service.ts`). No new crypto.
- `clientSecret` and `extra` are decrypted only inside the resolver, never in a controller.

### One resolver, used everywhere
- `ProviderKeyResolver.get(organizationId, provider)` returns `{ clientId, clientSecret, extra }`.
- Order:
  1. the workspace's own row;
  2. the install-wide `.env` keys, **only** if `HASHTAG_ENV_KEY_FALLBACK=true` (off for LeftHandDev, owner decision, see §8);
  3. otherwise **fail closed**: a clear "this workspace has no keys for X" error. It must never fall
     back to another workspace's keys.
- Small diff in providers:
  - Providers are singletons with no workspace context, so the resolver sets the context in an
    `AsyncLocalStorage` scope: `withProviderKeys(organizationId, fn)`.
  - Inside providers, `process.env.FACEBOOK_APP_ID` becomes `providerKeys().FACEBOOK_APP_ID`, a
    mechanical replacement. A lint rule then forbids `process.env.<key name>` in provider files.
  - `providerKeys()` **throws** if no scope is active. A missed call site fails loudly instead of
    silently using the env keys.
- Every place a provider runs must open the scope with the right workspace:

| Entry point | Workspace comes from |
|---|---|
| Connect: `generateAuthUrl` (`apps/backend/src/api/routes/integrations.controller.ts`, public API `public.integrations.controller.ts`, `enterprise.controller.ts`) | the signed-in org |
| OAuth callback `authenticate` | Redis `organization:<state>`, already written at connect time (`integrations.controller.ts:302`). The resolver must use this, never a request parameter |
| Token refresh (`refresh.integration.service.ts`, orchestrator `refresh.token.workflow.ts` / `integrations.activity.ts`) | `integration.organizationId` |
| Posting, comments, analytics, dashboard functions (orchestrator `post.activity.ts`, backend dashboard calls) | `integration.organizationId` |
| Webhooks that check an app secret (e.g. Meta `appsecret` checks around `instagram.provider.ts:1740`) | look up the integration by its external id, then its org. Automations stay off until this is done |

  The orchestrator (Temporal worker) and the backend use the **same** resolver package, so keys are read the same way in both.

### Who can see or change keys (avoiding upstream PR #2501's hole)
PR #2501 put keys on an **install-wide** screen. Every sign-up is the admin of its own workspace, so
any user could read and overwrite everyone's keys. Here:
- Keys belong to one workspace; there is no install-wide key screen in the UI.
- A new `Sections.PROVIDER_KEYS` permission lets **ADMIN or SUPERADMIN of that workspace** create,
  replace or delete its keys (`apps/backend/src/services/auth/permissions/`).
- The API **never returns a secret**. Reads show the provider, client id, the last 4 characters of
  the secret, who changed it and when.
- A replaced secret is overwritten; deleting a row disconnects nothing on its own. The UI warns that
  channels using those keys stop working.
- Each change writes an audit row (who, workspace, provider, when; never the value).
- Tests:
  - USER role gets 403;
  - an admin of workspace A can't read or change workspace B's keys (by id or by provider);
  - no response body or log line contains a secret;
  - the orchestrator refreshes a token with its own workspace's keys;
  - a missing scope throws.

### Order of networks
1. **Facebook Pages and Instagram** (the reason for the fork; see §4).
2. X, LinkedIn, then Google (YouTube, Business Profile).
3. Others only when a client needs them.

Networks without keys (Bluesky, Mastodon with per-user credentials) are untouched.

## 2. PKCE S256 on generic OIDC sign-in
- `apps/backend/src/services/auth/providers/oauth.provider.ts` sends no `code_challenge` today, so the
  identity provider's client had to be set up without PKCE.
- Change:
  - `generateLink` makes a 64-byte verifier and stores it in Redis under the `state` value (10 min,
    single use);
  - it sends `code_challenge` (S256) and `code_challenge_method=S256`;
  - `getToken` sends `code_verifier`.
- Rollout is lock-step. The identity provider refuses a challenge on a client without PKCE, and
  requires one on a client with it. So:
  1. deploy the image;
  2. switch the client to S256 at once;
  3. if either step fails, roll both back.
  The switch-over needs a short window when nobody is signing in.

## 3. The `state` gap on the "mobile" path
- `AuthService.checkExists` (`apps/backend/src/services/auth/auth.service.ts:389`) skips the
  `state === oauth_state cookie` check whenever the request carries a `redirect_uri`. It exists for
  the mobile app, which keeps no cookies.
- Anyone can add that field, so web sign-in can be pushed through the unchecked path: a login-CSRF
  risk.
- The GENERIC provider also ignores the posted `redirect_uri` (it always uses `FRONTEND_URL/settings`).
- Change:
  - for `GENERIC`, always require the state cookie;
  - for other providers, take the mobile path only when `MOBILE_APP_SCHEME` is set and the
    `redirect_uri` exactly matches it;
  - with PKCE (§2), the code is also tied to the verifier stored for that state.
- Tests:
  - a posted `redirect_uri` without the cookie is refused for GENERIC;
  - the web flow is unchanged.

## 4. Meta: Login for Business, `config_id`, and pasted system-user tokens
Found on the first install:
- Meta's newer apps get Facebook Login **for Business** (Instagram's own login isn't offered to new
  apps).
- Upstream's Instagram provider opens the classic dialog with a `scope=` list and no `config_id`.
  Meta refused it with error 100, "Invalid Scopes: instagram_manage_insights".
- A system-user token from a Login-for-Business configuration **never expires**. That is what a
  client's onboarding produces.

Two ways in, both per workspace (stored in `ProviderCredential.extra`):
- **A. `config_id` dialog.**
  - If the workspace has a `config_id`, the connect URL sends `config_id=` instead of `scope=`.
    The configuration defines the permissions.
  - The callback exchanges the code. A system-user token is stored as is: no `fb_exchange_token`,
    no 59-day expiry, and refresh becomes a no-op.
  - Granted permissions are checked against what posting needs, not upstream's full scope list.
- **B. Pasted token.**
  - A "Paste a system-user token" form, for ADMIN/SUPERADMIN only, in the Instagram and Facebook
    connect dialogs.
  - The server checks it with `debug_token`, using the workspace's own app id and secret:
    - the app id must match;
    - the token must be valid with no expiry, or report its expiry;
    - the needed permissions must be present.
  - Then it lists the Pages and Instagram accounts the token reaches, and the admin picks one.
  - The token is stored encrypted, like any channel token. It is never echoed back or logged.
  - It is typed into the page, never into chat, email or a URL.
- Scopes:
  - optional ones (insights, comments, messaging) become opt-in per workspace, so a client app
    without them still connects;
  - posting needs `instagram_content_publish` (+ `instagram_basic`), and for Pages
    `pages_manage_posts` / `pages_read_engagement` / `pages_show_list`.
- Tests against a real test app (owner's "haSHtag test", Live, Standard Access):
  - connect by `config_id`;
  - connect by pasted token;
  - post one photo, then delete it by hand;
  - a token from another app id is refused.

## 5. Following upstream (security first)
- Branch `hashtag` = an upstream **release tag** + our commits; `main` mirrors upstream untouched.
- Watch upstream releases daily (a scheduled check of `gh release list`).
- **Security releases** (upstream marks them, e.g. v2.26.2 "security update, upgrade now"): rebase
  and redeploy within **72 hours**. If the rebase is blocked, deploy plain upstream for that release
  and keep our changes off until they're rebased; the owner chooses.
- Other releases: rebase at most monthly.
- Each rebase:
  - `git rebase --onto vNEW vOLD hashtag` on a branch;
  - run the full test suite plus our tests (§1–§4);
  - run a staging install on the NAS with a copy of the database;
  - check the Prisma migrations apply in order.
- Keep the diff small:
  - the resolver lives in a new folder;
  - provider changes are mechanical (`process.env.X` → `providerKeys().X`), checked by the lint rule
    in §1.
- No upstream contributions (owner, 2026-12-10: no Postiz CLA, "we forked it for our own purposes").
  The fork stays a public AGPL fork that we rebase ourselves.

## 6. Build and deploy
- **CI**:
  - Inherited upstream workflows are disabled on this fork; they would push to upstream's registry.
  - A new workflow builds on our tags `hashtag-v<upstream>-<n>` (e.g. `hashtag-v2.26.2-1`).
  - It uses upstream's production Dockerfile (`Dockerfile.dev`, which upstream's own release images
    use).
  - It targets `linux/amd64` and pushes `ghcr.io/lefthanddev57/hashtag:<tag>`.
  - It prints the **digest** and records it in the GitHub release, together with the commit.
- **NAS**:
  - The compose file points at `ghcr.io/lefthanddev57/hashtag:<tag>@sha256:<digest>`.
  - The previous image's digest stays in the deploy notes for rollback.
  - The rest of the stack (Postgres, Redis, Temporal, Elasticsearch) stays pinned as today.
- **Before every deploy**:
  - `pg_dump` of the haSHtag DB **and** the Temporal DB (it holds scheduled posts);
  - a copy of `.env` (without `ENCRYPTION_KEY`, the stored tokens and app secrets can't be read).
  - This needs the NAS backup job the owner is deciding on.
- **Rollback**:
  - The image runs `prisma db push` at start-up. An older image refuses to drop columns or tables
    that hold data, and then **does not start**. Additive changes are not enough for a rollback.
  - Before every deploy, rehearse the rollback on a filled, upgraded copy with the previous
    published digest, and write down what has to be dropped first. Never accept data loss blindly.
  - Then: stop the app (`docker compose stop postiz`; Postgres stays up), back up, export and
    drop exactly those columns or tables, point compose at the previous digest and start it.
  - From v2.31.0 back to `hashtag-v2.26.2-8` (rehearsed 2027-01-01):
    `alter table "Organization" drop column "autoLinkPreview";`
    `alter table "User" drop column "sendInfoEmails", drop column "sessionsValidAfter";`
    `alter table "Post" drop column note;`
  - Dropping a column loses its values, so export them first (`psql`, on the upgraded database):
    `\copy (select id, "autoLinkPreview" from "Organization") to 'org.csv' csv`
    `\copy (select id, "sendInfoEmails", "sessionsValidAfter" from "User") to 'user.csv' csv`
    `\copy (select id, note from "Post" where note is not null) to 'post.csv' csv`
  - To upgrade again and keep the values, in this order. It keeps users out until the values are
    back, and leaves everything changed while rolled back alone:
    1. `docker compose stop postiz`, and put the upgraded digest back in `compose.yaml`.
    2. Add the columns (with defaults) without starting the app:
       `docker compose run --rm postiz pnpm run prisma-db-push`.
    3. Put the values back by id, with the statements below, in one `psql` session.
    4. `docker compose up -d --no-deps postiz` (not `start`, which would run the old container).
    `create temp table o (id text, a boolean);` `\copy o from 'org.csv' csv`
    `update "Organization" t set "autoLinkPreview" = o.a from o where t.id = o.id;`
    `create temp table u (id text, a boolean, b timestamp(3));` `\copy u from 'user.csv' csv`
    `update "User" t set "sendInfoEmails" = u.a, "sessionsValidAfter" = greatest(t."sessionsValidAfter", u.b)`
    `from u where t.id = u.id;` (`greatest` keeps a newer cutoff, from a password reset since)
    `create temp table p (id text, a text);` `\copy p from 'post.csv' csv`
    `update "Post" t set note = p.a from p where t.id = p.id;`
  - While rolled back, the old version does not read `sessionsValidAfter`: sign-in sessions it
    had refused work again. Rotate `JWT_SECRET` if that matters.
  - Restore the dump only if data is wrong.
- **AGPL**: the README's "Where the running service's source is" table names the exact tag that is
  deployed. The app footer also links to that tag.

## 7. Milestones (each a separate owner yes)
1. Resolver + permissions + the Meta config_id/pasted-token path for Facebook and Instagram.
   Tested locally with two workspaces and two Meta apps.
   **Built (branch `key-resolver`), see "Milestone 1 as built" below.**
2. PKCE + state fix. Tested locally against a lab identity provider.
3. CI image build; staging run on the NAS beside the live install, on a database copy.
4. Production switch, with the PKCE switch-over in the same window.
5. X and LinkedIn keys, then Google.

## 8. Decisions for the owner
Decided (owner, 2026-12-10: "env fallback off, both can enter keys"):
- **Env fallback: OFF.** `HASHTAG_ENV_KEY_FALLBACK` stays unset. A workspace without its own keys gets the
  "no keys for X" error and never uses the install-wide ones. The install's `.env` keeps no network app keys.
- **Who types keys in: both.** The client's own admin and the operator, as an ADMIN member of the
  client's workspace, can set keys (§1 already allows both). The audit row records which person made
  each change.

Also decided (owner, 2026-12-10):
- **Public container image** on GitHub's registry: yes, from milestone 3.
- **Postiz CLA / contributing upstream**: no.

## Milestone 1 as built (2026-12-10)
Code and tests only. No image, nothing deployed. Where it differs from the plan above:
- **Table:** `ProviderCredential` keeps `configId` as a plain column (it isn't a secret). Only
  `clientSecret` is encrypted, and there is no `extra` column yet.
- **Audit:** each save or removal writes a log line (workspace, key set, user; never a value), and
  the row keeps `updatedById`. There is no separate audit table.
- **No fallback code path at all:** `HASHTAG_ENV_KEY_FALLBACK` doesn't exist. Facebook Pages and
  Instagram no longer read `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` anywhere.
- **Scope:**
  - Signed-in requests (web and public API) run in the request's workspace, through a middleware
    after the auth middlewares.
  - The OAuth callback, connect links and page selection run in the workspace stored with the
    state.
  - Token refresh and the granted-scopes check run in the channel's workspace.
  - Anything else gets no keys and fails closed.
- **Meta automations (webhooks):** refused, because a webhook carries no workspace. Routing them
  per app is later work.
- **Other networks** (X, LinkedIn, Google, …) still read upstream's install-wide env keys. We set
  none of them, so they can't connect until milestone 5 moves them to workspace keys.
- **Pasted token:**
  - `POST /integrations/social/:integration/token` (workspace ADMIN or SUPERADMIN) stores it
    encrypted in Redis for 10 minutes under a one-time state.
  - The regular `social-connect` then calls the provider's `authenticateWithToken`, which checks
    it with `debug_token` against the workspace's own app.
  - From there the usual page selection and save run.
- **Tests:** `pnpm run test:hashtag` (Vitest, no database or network).
- **Local boot (2026-12-10):** the built backend and orchestrator ran against throwaway local
  Postgres, Redis and Temporal (nothing on the NAS), and `prisma db push` created the table.
  With two LOCAL workspaces plus a USER invited into the first:
  - workspace B saw none of A's keys and could not start a Meta connect;
  - A's dialog used A's app id and `config_id`;
  - the USER got 403 on list, save and token paste;
  - a pasted token went through `social-connect` to Meta's `debug_token`, which refused the fake
    app, and the state could not be used twice;
  - the secret is stored as `enc:v1:` and appears in no log line.
  The App keys screen was rendered and screenshotted. No real Meta app or token has been used yet.

### Security review of milestone 1 (2026-12-10): fixes on the same branch
1. **Sentry (medium):**
   - The scrubber now also filters `clientSecret` and `token` (keys, JSON and query patterns).
   - The bodies of `/provider-credentials`, `/integrations/social/:integration/token` and
     `social-connect` are never recorded (`ignoreIncomingRequestBody`).
   - The keys save is race-safe: an update first, then a create, and a create that loses a race
     (P2002) turns into an update. Keys removed meanwhile give a 409 instead of a row with no
     secret.
   - A test sends real Sentry error events for both routes and finds no secret. A control run
     without the scrubber shows the body does reach the event.
2. **`subscribeToAutomations`** (Facebook, Instagram) always runs in the channel's own workspace,
   including from the orchestrator.
3. **One-time states:** `login:` (OAuth providers) and `pasted:` are taken with GETDEL. Tests race
   three requests and only one reaches the provider.
4. **`organization:<state>`** is claimed with SET NX everywhere it is written (`reserveConnectState`):
   the dashboard, the public API, the enterprise route, connect links and token paste. A collision
   asks for a new auth URL, at most three times.
5. **Page tokens:**
   - Pages no longer carry their `access_token` back to the browser, on any connect. The saved page
     is looked up again server-side, as before.
   - The pasted token's one-time state goes through the tab's `sessionStorage`, not the address.
   - Page selection was already server-side (the stored login token).
6. **Instagram Login and Threads** still read install-wide keys
   (`INSTAGRAM_APP_*`, `THREADS_APP_*`):
   - they are off (never listed, never connected) through a generic provider field,
     `installWideKeys`;
   - the backend and orchestrator refuse to start when one of those variables is set;
   - they come back once they move to workspace keys (milestone 5).
- **End-to-end test:** a real Nest app (testing module, DI, the auth → keys middleware order, the
  global PoliciesGuard) with two workspaces. Each gets its own app in the connect URL, lists show no
  secret, and a USER gets 403 on all four routes. Vitest compiles the project with SWC so Nest's
  decorator metadata is kept.

### Later (M2 or after), from the same review, no change now
- `enc:v1:` has no associated data (AAD): someone who can write the database could swap one
  workspace's encrypted secret for another's. Bind the value to workspace and key set.
- Channel tokens, app secrets and the short-lived pasted tokens in Redis use the same encryption
  key. Consider a separate key per kind.
- Meta automation webhooks are always refused while they carry no workspace. Routing them per app
  is milestone 2+.

## Milestone 2 as built (2026-12-10): PKCE S256 and the state gap
Code and tests only (branch `oidc-pkce`). No image, nothing deployed, the identity provider unchanged.

**PKCE on the generic OIDC sign-in** (`apps/backend/src/services/auth/providers/oauth.provider.ts`):
- `generateLink` makes a 64-byte verifier and keeps it in Redis as `pkce:GENERIC:<state>`. It is
  claimed with SET NX and expires after 600 s, the lifetime of the `oauth_state` cookie. The link
  sends `code_challenge` (S256) and `code_challenge_method=S256`.
- `getToken` takes the verifier with GETDEL (single use) and sends it as `code_verifier`. A code
  without its state, or with a state that has no verifier, is refused before any token request.
- `AuthProviderAbstract.getToken` gained an optional `state` argument. The other providers ignore it.

**The state gap** (`AuthService.checkExists`):
- A provider can say it always needs the state cookie (`alwaysCheckState`). The generic OIDC
  provider does, so a `redirect_uri` in the body and `NOT_SECURED` no longer skip the check for it.
- For the other providers, the mobile path (no cookie) now runs only when the install has a mobile
  app (`MOBILE_APP_SCHEME` set) and the body's `redirect_uri` is exactly this install's
  `<NEXT_PUBLIC_BACKEND_URL>/auth/oauth-mobile-callback`. That is the only redirect that leads to the
  app's scheme. The scheme itself is never sent as a `redirect_uri`, so comparing against it would
  break the mobile app. Any other `redirect_uri` needs the cookie, as the web flow always did.
- `redirect_uri` is passed to the token request only on the mobile path.

**Not done: empty workspaces.** Every new LeftHandDev sign-in still gets its own empty workspace,
even when invited into another one. Avoiding that needs a user-only create (upstream only has
`createOrgAndUser`) and a change to the sign-up screen, so it is noted for a later milestone.

**Deploy switch-over (milestone 4, one window, both or neither):**
- The identity provider refuses a `code_challenge` for a client without PKCE
  ("'code_challenge' not enabled for this client"). It requires one for a client with S256.
- So the Rauthy client `hashtag` changes to `challenges: ["S256"]` in the same maintenance window as
  the switch from upstream Postiz to the haSHtag image:
  1. Announce a short window; nobody signs in.
  2. Switch the NAS compose image to the haSHtag digest and restart `postiz`.
  3. At once, set the Rauthy client's challenges to S256.
  4. Owner signs in with LeftHandDev; check that the authorize request carries `code_challenge`
     and that a sign-in without the state cookie is refused.
  5. If either step fails, roll back both: the previous image digest, and the client's challenges
     back to none.
- LeftHandDev's branded sign-in page already passes the challenge through (LHD PR #4 sends
  `code_challenge_method` only with a challenge), so no change is needed there.

### Security review of milestone 2 (2026-12-10): fixes on the same branch
1. **PKCE now protects a stolen code (medium).**
   - Before, the verifier was keyed by `state`. The state travels in the redirect URL, and the
     `oauth_state` cookie holds the same string, so anyone who saw that URL could finish the
     sign-in.
   - Now `GET /auth/oauth/GENERIC` also sets a separate random secret, `oauth_binding`, in a
     host-only, httpOnly, Secure, SameSite=Lax cookie that never appears in a URL.
   - The verifier is stored as `pkce:GENERIC:<sha256(binding)>` together with its state. The
     exchange needs the binding cookie, the matching state and the state cookie.
   - An e2e test shows that the URL's code and state with a forged `oauth_state` (or the attacker's
     own binding) give no token request and no auth cookie. Those attempts can't burn the real
     sign-in either.
2. **A failed sign-in** (missing or wrong cookie, unknown or used state, a code the identity
   provider refuses) is a 400 `{ code: 'sign_in_expired', message: 'Sign-in expired, try again' }`
   (`SignInExpired`), never a 500. The sign-in page then sends the person to
   `/auth/login?expired=1`, which says "Sign-in expired, try again".
3. **`GET /auth/oauth/:provider`** is rate limited per IP (ThrottlerRealIpGuard, 30 per 10 minutes).
   The Redis entry keeps its 600 s TTL.
4. **The mobile callback** is only defined when `NEXT_PUBLIC_BACKEND_URL` is a valid absolute
   https URL. A trailing slash is normalised. Otherwise the mobile path is off.
5. **A refused token request** logs only the HTTP status and the identity provider's error code,
   never its response text.
6. **Deploy note:** anyone in the middle of a sign-in at the switch-over (or with an old tab) fails
   once and lands on `/auth/login` with "Sign-in expired, try again"; they start again from there.
- **Redis:** GETDEL needs Redis 6.2+. The NAS runs Redis 7.2.17 (checked 2026-12-10).
- **NOT_SECURED (note only):** in a cross-origin development setup (frontend and backend on
  different sites) a SameSite=Lax binding cookie may not reach the backend's exchange call.
  haSHtag runs same-origin over https, so this only matters for local development across sites.

## Milestone 3 as built (2026-12-10): the image, and staging on the NAS
**Image:**
- `.github/workflows/hashtag-image.yml` runs on a `hashtag-v<postiz>-<n>` tag (or a manual run naming one).
- It builds `Dockerfile.dev` (upstream's release Dockerfile) for linux/amd64 and pushes `ghcr.io/lefthanddev57/hashtag:<tag>` with OCI labels: source, revision, version, AGPL-3.0.
- It writes the digest to the job summary and to a GitHub release of that tag. Deploys pin `<image>:<tag>@<digest>`.
- The actions are pinned by commit SHA. The repository allows only GitHub-owned and `docker/*` actions.
- Every inherited upstream workflow is disabled on this fork, and must stay so after a rebase: they push to upstream's registry and react to any tag.
- The image is public (owner's decision). It holds the code of the tag and no secrets: configuration comes from the environment at run time.

**Staging (NAS):** compose project `hashtag-staging`, beside the live `hashtag` and sharing nothing with it:
- its own Postgres (a restored `pg_dump` of the live database), Redis, Temporal and Elasticsearch, all fresh;
- its own keys (`JWT_SECRET`, `ENCRYPTION_KEY`), so the copy can't read live's encrypted values;
- a Caddy sidecar with an internal TLS certificate, bound to 127.0.0.1 on the NAS and reached over an SSH tunnel; it strips the cookie Domain like the live proxy;
- sign-in through a separate identity-provider client with PKCE S256 and its own group;
- no network keys and no posts.
