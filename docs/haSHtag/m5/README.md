# Milestone 5: the LeftHandDev look

Marked before/after screenshots (each change boxed and numbered, legend below
each image). BEFORE is the live `hashtag-v2.26.2-3`; AFTER is branch `rebrand`.
Both ran in a throwaway local stack with a local test account.

- `login.png`: sign-in page (dark)
- `launches-light.png`: calendar (light)
- `settings.png`: settings (dark)

How the rebrand is built, and what to do after an upstream merge:

- `apps/frontend/src/hashtag/theme.css` is the only stylesheet change. It loads
  last in the three root layouts.
- `apps/frontend/src/hashtag/brand.ts` holds the name and the links. The hand
  mark and wordmark sit next to it.
- `tools/hashtag/rebrand-titles.py`, `rebrand-strings.py` and
  `rebrand-code.py` rename Postiz in page titles, UI strings and component
  text. They are safe to run again after each upstream merge.
- `pnpm run test:hashtag` includes `brand.guard.hashtag.spec.ts`, which fails
  if the Postiz name, the font or the theme comes back.
