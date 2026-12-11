import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';

// haSHtag: an upstream merge must not bring the Postiz brand back silently.
// If one of these fails after a merge, re-run tools/hashtag/rebrand-*.py and
// look at what upstream added.
const repo = resolve(import.meta.dirname, '../../../..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8');
const walk = (dir: string, ext: RegExp): string[] =>
  readdirSync(join(repo, dir)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(join(repo, path)).isDirectory() ? walk(path, ext) : ext.test(name) ? [path] : [];
  });

describe('the LeftHandDev brand stays on', () => {
  it('every root layout loads the theme last and uses Geist', () => {
    for (const group of ['(app)', '(provider)', '(extension)']) {
      const layout = read(`apps/frontend/src/app/${group}/layout.tsx`);
      const styles = [...layout.matchAll(/^import '([^']+\.s?css)';$/gm)].map((m) => m[1]);
      expect(styles.at(-1), group).toBe('@gitroom/frontend/hashtag/theme.css');
      expect(layout, group).toContain('GeistSans.className');
      expect(layout, group).not.toContain('jakartaSans');
    }
  });

  it("upstream's font module hands out Geist", () => {
    const font = read('apps/frontend/src/fonts/plus-jakarta-sans/plus.jakarta.sans.font.ts');
    expect(font).toMatch(/export \{ GeistSans as jakartaSans \} from 'geist\/font\/sans'/);
  });

  it('no page title names Postiz', () => {
    const offenders = walk('apps/frontend/src/app', /\.tsx$/).filter((file) =>
      /title:[^\n]*(Postiz|Gitroom)|isGeneralServerSide\(\) \? 'Postiz/.test(read(file))
    );
    expect(offenders).toEqual([]);
  });

  it('the UI strings name haSHtag, except the kept upstream-product and billing keys', () => {
    const script = read('tools/hashtag/rebrand-strings.py');
    const keep = new Set(
      [...script.slice(script.indexOf('KEEP = {'), script.indexOf('}', script.indexOf('KEEP = {'))).matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1])
    );
    expect(keep.size).toBeGreaterThan(5);
    const dir = 'libraries/react-shared-libraries/src/translation/locales';
    const offenders: string[] = [];
    for (const locale of readdirSync(join(repo, dir))) {
      const strings: Record<string, string> = JSON.parse(read(`${dir}/${locale}/translation.json`));
      for (const [key, value] of Object.entries(strings)) {
        if (!keep.has(key) && /\bPostiz\b/.test(value)) offenders.push(`${locale}:${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('sign-in: the LeftHandDev panel, no Postiz marketing, our Terms and Privacy', () => {
    const auth = read('apps/frontend/src/app/(app)/auth/layout.tsx');
    expect(auth).toContain('hashtag-panel');
    expect(auth).not.toMatch(/20,000|TestimonialComponent|Postiz/);
    const offenders = walk('apps/frontend/src', /\.tsx?$/).filter((file) =>
      /postiz\.com\/(terms|privacy)/.test(read(file))
    );
    expect(offenders).toEqual([]);
  });

  it('the logos are the LeftHandDev hand, not the Postiz mark', () => {
    for (const file of [
      'apps/frontend/src/components/new-layout/logo.tsx',
      'apps/frontend/src/components/ui/logo-text.component.tsx',
    ]) {
      const source = read(file);
      expect(source, file).toMatch(/HandMark|Wordmark/);
      expect(source, file).not.toMatch(/#612BD3|<path/i);
    }
  });

  it('the theme keeps the flat, square look and the LeftHandDev palette', () => {
    const theme = read('apps/frontend/src/hashtag/theme.css');
    expect(theme).toMatch(/border-radius: 0 !important/);
    expect(theme).toMatch(/box-shadow: none !important/);
    for (const colour of ['#7f9fff', '#0b1740', '#2646b5', '#9db4ff']) expect(theme).toContain(colour);
  });
});
