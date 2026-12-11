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
      /title:[^\n]*(Postiz|Gitroom)|isGeneralServerSide\(\)\s*\?\s*'Postiz|title:\s*`[^`]*Postiz/.test(read(file))
    );
    expect(offenders).toEqual([]);
  });

  it('no text the frontend shows outside t() names Postiz, except upstream products and kept files', () => {
    // the same rules as tools/hashtag/rebrand-code.py, read from it
    const script = read('tools/hashtag/rebrand-code.py');
    const list = (name: string) => {
      const start = script.indexOf(`${name} = [`);
      return [...script.slice(start, script.indexOf(']', start)).matchAll(/'([^']+)'/g)].map((m) => m[1]);
    };
    const keepFiles = list('KEEP_FILES');
    const products = list('PRODUCT');
    expect(keepFiles.length).toBeGreaterThan(2);
    expect(products).toContain('CLI');
    const keys = new Set(Object.keys(JSON.parse(read('libraries/react-shared-libraries/src/translation/locales/en/translation.json'))));
    const blank = (s: string) => s.replace(/[^\n]/g, ' ');
    const name = new RegExp(`(?<!#)\\bPostiz\\b(?! (?:${products.join('|')})\\b)`, 'g');
    const offenders: string[] = [];
    for (const file of walk('apps/frontend/src', /\.tsx?$/)) {
      if (file.includes('/hashtag/') || file.includes('.spec.') || keepFiles.some((k) => file.startsWith(k))) continue;
      const masked = read(file)
        .replace(/\bt\(\s*['"]([A-Za-z0-9_]+)['"]\s*,\s*(['"`])((?:\\.|(?!\2)[\s\S])*?)\2/g, (m, key) => (keys.has(key) ? blank(m) : m))
        .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, blank)
        .replace(/^\s*import [^\n]*/gm, blank);
      for (const m of masked.matchAll(name)) {
        offenders.push(`${file}:${masked.slice(0, m.index).split('\n').length}`);
      }
    }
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
    expect(theme).toMatch(/box-shadow: var\(--tw-ring-offset-shadow, 0 0 #0000\), var\(--tw-ring-shadow, 0 0 #0000\) !important/);
    for (const colour of ['#7f9fff', '#0b1740', '#2646b5', '#9db4ff']) expect(theme).toContain(colour);
  });

  it('every gradient with a fixed colour in the frontend is flattened by the theme', () => {
    // the selectors of the rules that drop the gradient image
    const theme = [...read('apps/frontend/src/hashtag/theme.css').toLowerCase().matchAll(/([^{}]*)\{([^}]*)\}/g)]
      .filter(([, , body]) => /background-image: none !important/.test(body))
      .map(([, selectors]) => selectors)
      .join('\n');
    const covered = (stop: string) => theme.includes(`[class*='${stop}' i]`);
    // A gradient stop (from-, via-, to-) fixed to one colour: a hex
    // (`to-[#8b5cf6]`) or a Tailwind palette colour (`via-purple-500`). Stops
    // on theme tokens (`from-seventh`) follow the palette already, and
    // hover:/dark: variants are covered by the base rule dropping the image.
    const palette =
      'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
    const stop = new RegExp(`(?<![\\w:-])(?:from|via|to)-(?:\\[#[0-9a-f]{3,8}\\]|(?:${palette})-\\d{2,3})(?![\\w-])`, 'gi');
    const missing = walk('apps/frontend/src', /\.tsx$/).flatMap((file) => {
      const source = read(file);
      if (!/bg-gradient-to-|bg-\[(?:linear|radial|conic)-gradient/.test(source)) return [];
      // One class string at a time: the text between quotes on one line. A
      // rule on any of its stops flattens the whole gradient; a stop on its
      // own (a class list split across lines or clsx() strings) needs its own.
      return [...new Set(source.split(/['"`\n]/))].flatMap((chunk) => {
        const stops = [...chunk.matchAll(stop)].map((m) => m[0].toLowerCase());
        return stops.length && !stops.some(covered) ? stops.map((s) => `${file}: ${s}`) : [];
      });
    });
    expect(missing).toEqual([]);
  });

  it('no arbitrary gradient class in the frontend uses a fixed hue (greys and white are fine)', () => {
    // bg-[linear-gradient(...)] has no from-/to- for a theme rule to hook on,
    // so a coloured one would slip past the theme; only neutral ones may stay
    const channels = (colour: string): number[] => {
      if (colour.startsWith('#')) {
        const hex = colour.length <= 5 ? colour.slice(1, 4).replace(/./g, (c) => c + c) : colour.slice(1, 7);
        return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      }
      return colour.match(/\d+/g)!.slice(0, 3).map(Number);
    };
    const offenders = walk('apps/frontend/src', /\.tsx$/).flatMap((file) =>
      [...read(file).matchAll(/bg-\[(?:linear|radial|conic)-gradient\([^\]]*\]/gi)]
        .filter((m) =>
          [...m[0].matchAll(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d+\s*[,_]\s*\d+\s*[,_]\s*\d+/gi)].some((c) => {
            const [r, g, b] = channels(c[0]);
            return Math.max(r, g, b) - Math.min(r, g, b) > 16;
          })
        )
        .map((m) => `${file}: ${m[0]}`)
    );
    expect(offenders).toEqual([]);
  });
});
