import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';

// docs/PERF.md: initial JS (gzip, before lazy chunks) ≤ 250 KB.
const INITIAL_JS_BUDGET_KB = 250;
const DIST = 'dist';
const html = `${DIST}/index.html`;
const strict = Boolean(process.env.CI_STRICT);
const LAZY_CHUNKS = [
  'physiologyPanel',
  'perfOverlay',
  'wireM3',
  'wireM4',
  'helpOverlay',
  'wireM6',
  'quiz',
  'wireM5',
  'debrief',
  'wireM7',
  'tunePanel',
  'tierBenchmark',
]; // dynamic import()

if (!existsSync(html) && !strict)
  console.warn('bundle-size: dist missing, skipping (run npm run build first)');

/** Static import closure of a built chunk (dynamic imports excluded). */
function closure(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const src = readFileSync(`${DIST}/assets/${file}`, 'utf8');
  for (const m of src.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) closure(m[1] as string, seen);
  return seen;
}
const chunkOf = (name: string): string => {
  const f = readdirSync(`${DIST}/assets`).find((n) => n.startsWith(`${name}-`) && n.endsWith('.js'));
  if (!f) throw new Error(`${name} chunk missing`);
  return f;
};

// The page starts with src/boot.ts, which then loads one operation: budget = boot + that operation's static imports.
test.skipIf(!existsSync(html) && !strict).each(['main', 'bullectomy'])(
  'initial JS of %s gzip within budget',
  (operation) => {
    expect(existsSync(html), 'dist/index.html missing: run npm run build first').toBe(true);
    const src = readFileSync(html, 'utf8');
    const entry = src.match(/<script[^>]+type="module"[^>]+src="\/assets\/([^"]+)"/)?.[1] ?? '';
    const files = [...closure(chunkOf(operation), closure(entry))];
    const kb = files.reduce((sum, f) => sum + gzipSync(readFileSync(`${DIST}/assets/${f}`)).length, 0) / 1024;
    console.log(
      `${operation} JS gzip: ${kb.toFixed(1)} KB / ${INITIAL_JS_BUDGET_KB} KB (${files.join(', ')})`,
    );
    expect(kb).toBeLessThanOrEqual(INITIAL_JS_BUDGET_KB);
  },
);

test.skipIf(!existsSync(html) && !strict)('the chooser downloads no operation code', () => {
  const src = readFileSync(html, 'utf8');
  for (const name of ['main', 'bullectomy']) expect(src).not.toContain(chunkOf(name));
});

test.skipIf(!existsSync(html) && !strict)('panel chunks are lazy (emitted, not in the initial JS)', () => {
  const src = readFileSync(html, 'utf8');
  const assets = readdirSync(`${DIST}/assets`);
  for (const name of LAZY_CHUNKS) {
    const chunk = assets.find((f) => f.startsWith(`${name}-`) && f.endsWith('.js'));
    expect(chunk, `${name} chunk missing`).toBeDefined();
    expect(src).not.toContain(chunk);
  }
});
