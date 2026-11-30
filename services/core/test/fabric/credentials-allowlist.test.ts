/**
 * PS1 + PV2: plan usage is read only from channels the vendor provides, never from a sign-in token.
 * This test fails the build on:
 *   1. any write of a credential-like file outside the allow-list below (each entry says why), and
 *   2. any code that names a vendor's sign-in file or keychain entry (Claude Code's .credentials.json,
 *      Codex's auth.json, Gemini's oauth_creds.json, a keychain read), wherever it is.
 * It reads the source text of Core, the bridge, the Controller, Knowledge, the packages, the desktop
 * shell and the scripts. Comments are left out, so a note that says "never read auth.json" is fine.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..', '..', '..');
const ROOTS = ['services', 'packages', 'apps/desktop', 'scripts'];
const SKIP = new Set([
  'node_modules',
  'test',
  'tests',
  'dist',
  'target',
  '.venv',
  '__pycache__',
  'fixtures',
  'gen',
  '.cache',
]);
const EXTS = /\.(ts|mts|mjs|js|cjs|rs|py)$/;

/** Files that may write a credential-like file, and why. Adding one needs a reason a reviewer accepts. */
const WRITE_ALLOW: Readonly<Record<string, string>> = {
  'scripts/runtime.mjs':
    'the dev runtime generates its own local secrets once (database password, gateway token) into .ancile, mode 600; no vendor credential',
};

/** Files that may name a vendor sign-in file, and why (a guard list that refuses them, never reads them). */
const NAME_ALLOW: Readonly<Record<string, string>> = {};

const CREDENTIAL =
  /secret|credential|\btokens?\b|access_token|refresh_token|auth\.json|\boauth|api[_-]?key|keyring|keychain|install[_-]?key|\.claude[/\\'"]|\.codex|\.gemini|\.copilot/i;
const VENDOR_SIGN_IN =
  /\.credentials\.json|['"`/\\]auth\.json|oauth_creds\.json|Claude Code-credentials|find-generic-password|keytar|github-copilot[/\\]hosts\.json/;
const WRITE_CALL =
  /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|copyFile|copyFileSync|renameSync|fs::write|File::create|write_all)\s*\(|\bopen\s*\([^)]*['"](w|a|wb|ab|w\+)['"]/g;

function files(dir: string, out: string[] = []): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    if (SKIP.has(n) || n.startsWith('.')) continue;
    const p = join(dir, n);
    const st = statSync(p);
    if (st.isDirectory()) files(p, out);
    else if (EXTS.test(n) && !/\.test\.|\.spec\.|\.d\.ts$/.test(n)) out.push(p);
  }
  return out;
}

/** The text without comments: line comments, block comments and Python comments. */
function code(text: string, file: string): string {
  // Line comments first (a block opener inside one is not a block), then blocks that start a token.
  let t = text.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  t = t.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1 ');
  if (file.endsWith('.py')) t = t.replace(/(^|\s)#[^\n]*/g, '$1').replace(/"""[\s\S]*?"""/g, ' ');
  return t;
}

/** The argument text of a call that starts at `i` (just after its open bracket), up to 600 characters. */
function args(text: string, i: number): string {
  let depth = 1;
  let j = i;
  for (; j < text.length && j < i + 600 && depth > 0; j++) {
    if (text[j] === '(') depth++;
    else if (text[j] === ')') depth--;
  }
  return text.slice(i, j);
}

const scan = () => {
  const writes: string[] = [];
  const names: string[] = [];
  for (const r of ROOTS)
    for (const f of files(join(ROOT, r))) {
      const rel = relative(ROOT, f).replaceAll('\\', '/');
      const text = code(readFileSync(f, 'utf8'), f);
      for (const m of text.matchAll(WRITE_CALL)) {
        const at = (m.index ?? 0) + m[0].length;
        const a = `${text.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0)}${args(text, at)}`;
        if (CREDENTIAL.test(a) && !WRITE_ALLOW[rel]) writes.push(`${rel}: ${m[0]}${a.slice(40, 120).trim()}`);
      }
      if (VENDOR_SIGN_IN.test(text) && !NAME_ALLOW[rel]) names.push(rel);
    }
  return { writes, names };
};

describe('credentials', () => {
  const found = scan();

  it('scans the code it is meant to (a guard that reads nothing proves nothing)', () => {
    const n = ROOTS.flatMap((r) => files(join(ROOT, r))).length;
    expect(n).toBeGreaterThan(200);
  });

  it('writes a credential-like file only where the allow-list says, and says why', () => {
    expect(found.writes).toEqual([]);
  });

  it("never names a vendor's sign-in file or keychain entry", () => {
    expect(found.names).toEqual([]);
  });

  it('would catch a new credential write and a sign-in read', () => {
    const bad = code(
      "await writeFile(join(home, '.codex', 'tokens.json'), t);\nconst c = readFileSync(join(home, '.claude', '.credentials.json'));",
      'x.ts',
    );
    const hits = [...bad.matchAll(WRITE_CALL)].filter((m) =>
      CREDENTIAL.test(args(bad, (m.index ?? 0) + m[0].length)),
    );
    expect(hits).toHaveLength(1);
    expect(VENDOR_SIGN_IN.test(bad)).toBe(true);
    // A comment that only says what is never read is fine.
    expect(VENDOR_SIGN_IN.test(code('// Ancile never reads .credentials.json', 'x.ts'))).toBe(false);
  });
});
