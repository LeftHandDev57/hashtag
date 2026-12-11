#!/usr/bin/env python3
"""haSHtag: the app's own name in the UI strings is haSHtag, in every locale.
Re-runnable after an upstream merge. Keys in KEEP stay as upstream wrote them:
they name upstream's own products (the Postiz CLI, n8n node, the official
connector, self-hosted Postiz) or belong to the billing screens, which are
off on haSHtag (no Stripe)."""
import json, pathlib, re

KEEP = {
    # upstream's products, which also work with this instance
    'check_n8n',
    'cli_onboarding_description',
    'chat_onboarding_description',
    'connector_onboarding_description',
    'connector_self_hosted_description',
    'watch_tutorial_title',
    'watch_tutorial_description',
    # billing / marketing screens, off without Stripe
    'join_10000_entrepreneurs_who_use_postiz',
    'faq_am_i_going_to_be_charged_by_postiz',
    'faq_to_confirm_credit_card_information_postiz_will_hold',
    'faq_can_i_trust_postiz_gitroom',
    'faq_postiz_gitroom_is_proudly_open_source',
    'faq_postiz_gitroom_allows_you_to_schedule_posts',
    'billing_postiz_grow_social',
}
NAME = re.compile(r'\bPostiz\b', re.ASCII)  # ASCII: "Postizの" counts too
root = pathlib.Path(__file__).resolve().parents[2] / 'libraries/react-shared-libraries/src/translation/locales'

LINE = re.compile(r'^(\s*"([^"\\]*(?:\\.[^"\\]*)*)"\s*:\s*)(".*)$')

if __name__ == '__main__':
    # a text edit, line by line, so the files keep upstream's exact layout
    # (they contain duplicate keys a JSON round-trip would drop)
    total = 0
    for p in sorted(root.glob('*/translation.json')):
        lines = p.read_text().split('\n')
        n = 0
        for i, line in enumerate(lines):
            m = LINE.match(line)
            if not m or m.group(2) in KEEP:
                continue
            # decode the JSON string, rename in the VALUE (so "\\nPostiz" counts,
            # as it does for the guard test), and re-encode only what changed
            raw = m.group(3)
            value, end = json.JSONDecoder().raw_decode(raw)
            if not isinstance(value, str):
                continue
            renamed = NAME.sub('haSHtag', value)
            if renamed != value:
                lines[i] = m.group(1) + json.dumps(renamed, ensure_ascii=False) + raw[end:]
                n += 1
        if n:
            p.write_text('\n'.join(lines))
            json.loads(p.read_text())  # still valid JSON
        total += n
        print(f'{p.parent.name}: {n}')
    print('total', total)
