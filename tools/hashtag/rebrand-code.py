#!/usr/bin/env python3
"""haSHtag: the app's own name in text the frontend shows outside t() (where
the locale files, see rebrand-strings.py, decide). Re-runnable after an
upstream merge. Upstream's own products keep their name (PRODUCT), and the
files in KEEP_FILES are left as upstream wrote them (billing, off without
Stripe; upstream's CLI/skill/self-hosted connector docs; the tutorial video).
The guard test (apps/frontend/src/hashtag/brand.guard.hashtag.spec.ts) reads
both lists from this file."""
import json, pathlib, re

KEEP_FILES = [
    'apps/frontend/src/components/billing/',
    'apps/frontend/src/components/new-layout/billing.after.tsx',
    'apps/frontend/src/components/oauth/self.hosted.component.tsx',
    'apps/frontend/src/components/public-api/public.component.tsx',
    'apps/frontend/src/components/onboarding/onboarding.modal.tsx',
]
# "Postiz" followed by one of these names upstream's product, not this app
# "#Postiz" is the caption TikTok itself adds to uploads, also kept
PRODUCT = ['browser extension', 'CLI', 'skill', 'Cloud', 'instance', 'Tutorial']

repo = pathlib.Path(__file__).resolve().parents[2]
NAME = re.compile(r'(?<!#)\bPostiz\b(?! (?:' + '|'.join(map(re.escape, PRODUCT)) + r')\b)', re.A)
EN = repo / 'libraries/react-shared-libraries/src/translation/locales/en/translation.json'
# t('key', 'default'): the locale value wins at run time, so the default is left alone
T = re.compile(r"""\bt\(\s*['"]([A-Za-z0-9_]+)['"]\s*,\s*(['"`])((?:\\.|(?!\2).)*?)\2""", re.S)
COMMENT = re.compile(r"//[^\n]*|/\*.*?\*/", re.S)


def blank(m):
    return re.sub(r'[^\n]', ' ', m.group(0))


def visible_names(source, keys):
    """Positions of the app's name in text the user sees."""
    masked = T.sub(lambda m: blank(m) if m.group(1) in keys else m.group(0), source)
    masked = COMMENT.sub(blank, masked)
    masked = re.sub(r'^\s*import [^\n]*', blank, masked, flags=re.M)
    return [m.start() for m in NAME.finditer(masked)]


def files():
    for p in sorted((repo / 'apps/frontend/src').rglob('*.ts*')):
        rel = str(p.relative_to(repo))
        if '/hashtag/' in rel or '.spec.' in rel or any(rel.startswith(k) for k in KEEP_FILES):
            continue
        yield rel, p


if __name__ == '__main__':
    keys = set(json.loads(EN.read_text()))
    changed = 0
    for rel, p in files():
        s = p.read_text()
        spots = visible_names(s, keys)
        if not spots:
            continue
        for start in reversed(spots):
            s = s[:start] + 'haSHtag' + s[start + len('Postiz'):]
        p.write_text(s)
        changed += 1
        print(f'{rel}: {len(spots)}')
    print('files', changed)
