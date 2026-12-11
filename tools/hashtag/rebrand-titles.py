#!/usr/bin/env python3
"""haSHtag: page titles name haSHtag, not Postiz. Re-runnable after an upstream
merge (it only touches the Postiz/Gitroom title patterns it knows)."""
import pathlib, re, sys

root = pathlib.Path(__file__).resolve().parents[2] / 'apps/frontend/src/app'
IMPORT = "import { brandTitle } from '@gitroom/frontend/hashtag/brand';"
changed = []
for p in root.rglob('*.tsx'):
    s = o = p.read_text()
    # `${isGeneralServerSide() ? 'Postiz' : 'Gitroom'} Page`
    s = re.sub(r"`\$\{isGeneralServerSide\(\) \? 'Postiz' : 'Gitroom'\} ([^`]+)`", lambda m: f"brandTitle('{m.group(1)}')", s)
    # `${isGeneralServerSide() ? 'Postiz Calendar' : 'Gitroom Launches'}`
    s = s.replace("`${isGeneralServerSide() ? 'Postiz Calendar' : 'Gitroom Launches'}`", "brandTitle('Calendar')")
    # `${\n    isGeneralServerSide() ? 'Postiz' : 'Gitroom'\n  } Page`
    s = re.sub(r"`\$\{\s*isGeneralServerSide\(\) \? 'Postiz' : 'Gitroom'\s*\} (?:- )?([^`]+)`", lambda m: f"brandTitle('{m.group(1)}')", s)
    s = s.replace("title: 'Postiz - Agent'", "title: brandTitle('Agent')")
    if s == o:
        continue
    if IMPORT not in s:
        s = IMPORT + '\n' + s
    if 'isGeneralServerSide(' not in s:
        s = re.sub(r"^import \{ isGeneralServerSide \} from '[^']+';\n", '', s, flags=re.M)
    p.write_text(s)
    changed.append(str(p.relative_to(root)))
print(len(changed), 'files'); [print(' ', c) for c in sorted(changed)]
