/**
 * ------------------------------------------------------------------
 *  Title    |  DX6: ratchets that may only shrink
 *  Ref      |  DX6-SC11 · the same idea as
 *           |  containerQueries, tokenGuard and the gallery baseline
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Freeze old breaches of five rules so none can grow and
 *           |  every one that is fixed gets recorded:
 *           |    1. files over 800 lines (the list, in steps of 50)
 *           |    2. type escapes (as any, @ts-expect-error, and
 *           |       @ts-expect-error with no reason after it)
 *           |    3. blocking process starts (execSync, spawnSync,
 *           |       execFileSync) outside the allow-list
 *           |    4. literal colours in Cockpit .ts files (tokenGuard
 *           |       already holds .tsx and .css at zero)
 *           |    5. writes to a secret, key or token path outside the
 *           |       allow-list
 *  How      |  baseline.json holds a count per file. A file whose
 *           |  count grew, or a new file that breaks a rule, fails
 *           |  with its name. A count that fell fails too, asking you
 *           |  to lower the number: run with ANCILE_RATCHET=record.
 *  Note     |  Each rule has a test that proves it can fail (a fake
 *           |  count one over its baseline). Allow-list entries need a
 *           |  reason on the line. TypeScript and module JS only;
 *           |  the Python service has ruff and mypy for its own.
 * ------------------------------------------------------------------
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compare, countBy, countMatches, ROOT, type Source, sortKeys } from './scan';

const BASELINE = join(import.meta.dirname, 'baseline.json');
const RECORD = process.env.ANCILE_RATCHET === 'record';
// The website (apps/site) is not part of the published repository; its baseline entries need its files only where it exists.
const siteAbsent = (file: string) => file.startsWith('apps/site/') && !existsSync(join(ROOT, 'apps', 'site'));

type Baseline = Record<string, Record<string, number>>;
const baseline: Baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
const recorded: Baseline = {};

/** Test code, scripts and configs may start processes: they are not the product. */
const isHarness = (p: string) =>
  /(^|\/)(test|tests|scripts|__tests__)\//.test(p) ||
  /\.(test|spec|stories)\.[mc]?[jt]sx?$/.test(p) ||
  /(^|\/)[^/]*\.config\.[mc]?[jt]s$/.test(p);

const LONG_FILE_LINES = 800;
const STEP = 50;

/**
 * Where secrets are meant to be written. Each is the one module for its kind of secret;
 * a new writer elsewhere must be added here with a reason, or fixed.
 */
const CREDENTIAL_WRITERS: readonly [RegExp, string][] = [
  [
    /^services\/core\/src\/(secrets|credentials|licence)[^/]*(\/|\.ts$)/,
    'Core: the one secret store and the licence token',
  ],
  [
    /^services\/core\/src\/http\/(localKey|localAuth|session)[^/]*\.ts$/,
    'Core: the install key and the paired session',
  ],
  [/^services\/controller\/src\//, 'Controller: its own keys, a separate deployable'],
];

const ratchets: Record<string, { why: string; count: (s: Source) => number }> = {
  'long-files': {
    why: `files over ${LONG_FILE_LINES} lines (split one when you next work in it)`,
    count: (s) => (s.lines.length > LONG_FILE_LINES ? Math.ceil(s.lines.length / STEP) * STEP : 0),
  },
  'type-escapes': {
    why: 'as any, @ts-ignore, or @ts-expect-error with no reason (write the reason, or type it)',
    count: (s) =>
      countMatches(s, /\bas any\b|@ts-ignore/g) + countMatches(s, /@ts-expect-error(?:\s*(?:\*\/)?\s*$)/g),
  },
  'blocking-starts': {
    why: 'execSync, spawnSync or execFileSync in product code (use the async form, or add the file to the allow-list with a reason)',
    count: (s) => (isHarness(s.path) ? 0 : countMatches(s, /\b(?:execSync|spawnSync|execFileSync)\s*\(/g)),
  },
  'raw-colours-ts': {
    why: 'a literal colour in a Cockpit .ts file (use an Aperture token)',
    count: (s) =>
      /^apps\/cockpit\/src\/.*\.ts$/.test(s.path) && !isHarness(s.path)
        ? countMatches(s, /#[0-9a-fA-F]{6}\b|\b(?:rgba?|hsla?)\(\s*\d/g, (l) => /^\s*(\/\/|\*|\/\*)/.test(l))
        : 0,
  },
  'credential-writes': {
    why: 'a write to a secret, key or token path outside the allow-list (go through the secret store)',
    count: (s) => {
      if (isHarness(s.path) || CREDENTIAL_WRITERS.some(([re]) => re.test(s.path))) return 0;
      let n = 0;
      s.lines.forEach((l, i) => {
        if (
          !/\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|copyFile|copyFileSync)\s*\(/.test(
            l,
          )
        )
          return;
        const near = `${l}\n${s.lines[i + 1] ?? ''}`;
        if (
          /secret|token|credential|password|private[-_]?key|\.env\b|id_rsa|\.pem\b|\.key\b|api[-_]?key/i.test(
            near,
          )
        )
          n++;
      });
      return n;
    },
  },
};

// The first ratchet reads every file in the repository; beside the rest of the suite that can pass 5 s.
describe('DX6: ratchets that may only shrink', { timeout: 60_000 }, () => {
  for (const [name, r] of Object.entries(ratchets))
    it(`${name}: ${r.why}`, () => {
      const now = countBy(r.count);
      recorded[name] = now;
      if (RECORD) return;
      const { grew, shrank } = compare(now, baseline[name] ?? {}, siteAbsent);
      expect(grew, `${name} grew. ${r.why}`).toEqual([]);
      expect(
        shrank,
        `${name} shrank. Lower its number: run the ratchets with ANCILE_RATCHET=record and commit baseline.json.`,
      ).toEqual([]);
    });

  afterAll(() => {
    if (RECORD)
      writeFileSync(
        BASELINE,
        `${JSON.stringify(sortKeys(Object.fromEntries(Object.entries(recorded).map(([k, v]) => [k, sortKeys(v)]))), null, 2)}\n`,
      );
  });
});

describe('DX6: each ratchet can fail', () => {
  it('a count one over its baseline is named as grown', () => {
    expect(compare({ 'a.ts': 4 }, { 'a.ts': 3 }).grew).toEqual(['a.ts: 4 (was 3)']);
  });
  it('a new file that breaks a rule is named as grown', () => {
    expect(compare({ 'new.ts': 1 }, {}).grew).toEqual(['new.ts: 1 (was 0)']);
  });
  it('a count that fell asks for the baseline to be lowered', () => {
    expect(compare({ 'a.ts': 2 }, { 'a.ts': 3 }).shrank).toEqual(['a.ts: 2 (baseline 3)']);
    expect(compare({}, { 'a.ts': 3 }).shrank).toEqual(['a.ts: 0 (baseline 3)']);
  });
  it('an equal count passes', () => {
    expect(compare({ 'a.ts': 3 }, { 'a.ts': 3 })).toEqual({ grew: [], shrank: [] });
  });
  it('the rules see what they should', () => {
    const src = (path: string, ...lines: string[]): Source => ({ path, lines });
    expect(ratchets['type-escapes']?.count(src('a.ts', 'const x = y as any;', '// @ts-ignore'))).toBe(2);
    expect(
      ratchets['type-escapes']?.count(
        src('a.ts', '// @ts-expect-error', '// @ts-expect-error: the mock is partial'),
      ),
    ).toBe(1);
    expect(ratchets['blocking-starts']?.count(src('services/core/src/a.ts', 'execSync("x")'))).toBe(1);
    expect(ratchets['blocking-starts']?.count(src('services/core/test/a.ts', 'execSync("x")'))).toBe(0);
    expect(ratchets['raw-colours-ts']?.count(src('apps/cockpit/src/a.ts', "const c = '#ff00aa';"))).toBe(1);
    expect(
      ratchets['credential-writes']?.count(
        src('services/core/src/x.ts', "await writeFile(join(dir, 'token.json'), t);"),
      ),
    ).toBe(1);
    expect(
      ratchets['credential-writes']?.count(
        src('services/core/src/secrets.ts', "await writeFile(join(dir, 'token.json'), t);"),
      ),
    ).toBe(0);
    expect(ratchets['long-files']?.count(src('a.ts', ...Array(801).fill('x')))).toBe(850);
  });
  it('paths read the same on Windows and elsewhere: forward slashes, no drive letters', () => {
    for (const rule of Object.values(baseline))
      for (const p of Object.keys(rule)) expect(p).not.toMatch(/\\|^[A-Za-z]:/);
  });
});
