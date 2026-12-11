# Onboarding wizard: flat buttons

Before (live `hashtag-v2.26.2-4`) and after (this branch, theme rules applied in the
browser), each change boxed and numbered with a legend.

| Image | Changes |
| --- | --- |
| [dark-step1.png](dark-step1.png) | 1. Continue: flat LeftHandDev blue, ink text (6.9:1), not the purple gradient |
| [light-step2.png](light-step2.png) | 1. API tab text: accent blue (6.9:1), not lilac (2.3:1). 2. Continue / Skip: flat blue |
| [dark-step3.png](dark-step3.png) | 1. Get Started: flat blue, ink text (6.9:1), not the green gradient (2.5:1) |

All of it is in `apps/frontend/src/hashtag/theme.css`; no upstream component changed.
Step 3 keeps upstream's tutorial video on purpose (the owner's choice).
