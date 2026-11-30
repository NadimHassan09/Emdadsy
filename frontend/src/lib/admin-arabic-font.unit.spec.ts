import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Arabic in the admin panel never got an Arabic face: `body` uses `--font-sans` (Inter first, no
 * Arabic glyphs), so the `[lang='ar']` rule on <html> never reached any text, and the shared
 * `--font-arabic` token named a family that does not exist ('IBM Plex Arabic').
 * Same fix as the client portal (M2-02a part 2): self-hosted IBM Plex Sans Arabic, one stack.
 */
const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const faces = (css: string) => [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);

describe('A1 — the Arabic face is self-hosted and sized to sit with Inter', () => {
  const fontCss = () => read('src/styles/arabic-font.css');

  it('four weights (400, 500, 600, 700)', () => {
    expect(faces(fontCss()).map((f) => f.match(/font-weight:\s*(\d+)/)?.[1]).sort()).toEqual(['400', '500', '600', '700']);
  });

  it('each face: Arabic letters only, 110% size, swap, one family name', () => {
    for (const face of faces(fontCss())) {
      expect(face).toMatch(/font-family:\s*'EMDAD Arabic'/);
      expect(face).toMatch(/unicode-range:[^;]*U\+0600-06FF/);
      expect(face).not.toMatch(/unicode-range:[^;]*U\+0000/);
      expect(face).toMatch(/size-adjust:\s*110%/);
      expect(face).toMatch(/font-display:\s*swap/);
    }
  });

  it('every font file it points to exists in the installed package', () => {
    const urls = faces(fontCss()).flatMap((f) => [...f.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]));
    expect(urls.length).toBeGreaterThanOrEqual(4);
    for (const url of urls) expect(existsSync(resolve(root, 'node_modules', url)), url).toBe(true);
  });
});

describe('A2 — the admin styles load it, with one stack for both languages', () => {
  it('styles.css imports the font CSS', () => {
    expect(read('src/styles.css')).toMatch(/@import '\.\/styles\/arabic-font\.css';/);
  });

  it('sans and arabic tokens are Inter, then EMDAD Arabic', () => {
    expect(read('src/styles.css')).toMatch(/--font-sans:\s*'Inter',\s*'EMDAD Arabic',/);
    expect(read('src/styles.css')).toMatch(/--font-arabic:\s*'Inter',\s*'EMDAD Arabic',/);
  });
});

describe('A3 — the shared token names a family that exists', () => {
  it("--font-arabic says 'IBM Plex Sans Arabic', not 'IBM Plex Arabic'", () => {
    const tokens = read('../shared/design-system-next/tokens.css');
    expect(tokens).toMatch(/--font-arabic:\s*'IBM Plex Sans Arabic'/);
    expect(tokens).not.toMatch(/'IBM Plex Arabic'/);
  });
});

describe('A4 — admin and client use the same Arabic face definition', () => {
  it('the @font-face blocks are identical', () => {
    const norm = (css: string) => faces(css).map((f) => f.replace(/\s+/g, ' ').trim());
    expect(norm(read('src/styles/arabic-font.css'))).toEqual(norm(read('../client-frontend/src/styles/arabic-font.css')));
  });
});
