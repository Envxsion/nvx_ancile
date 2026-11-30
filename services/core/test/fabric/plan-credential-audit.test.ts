/**
 * PV2a: the audit for plans. No code path reads a plan's sign-in: the build fails if any source file names
 * a known vendor credential file or token store. It widens FB1a's credentials test (credentials-allowlist)
 * to every plan in the verdict list and to the Cockpit, in Windows and POSIX spellings. Comments are left
 * out, so a note that says what is never read is fine. Nothing is read outside the source tree.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..', '..', '..');
const ROOTS = ['services', 'packages', 'apps/cockpit/src', 'apps/desktop', 'scripts'];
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
const EXTS = /\.(ts|tsx|mts|mjs|js|cjs|rs|py)$/;

const SEP = String.raw`[/\\]+`;
/** Each plan's known sign-in file or token store. A new plan adds its own here. */
const KNOWN: Readonly<Record<string, RegExp>> = {
  'Claude Code (.claude/.credentials.json, its keychain entry)':
    /\.credentials\.json|Claude Code-credentials/,
  'Codex (.codex/auth.json)': new RegExp(String.raw`\.codex${SEP}auth\.json|['"\`/\\]auth\.json`),
  'Gemini CLI and Qwen Code (oauth_creds.json)': /oauth_creds\.json/,
  'GitHub Copilot (github-copilot/hosts.json, apps.json, .copilot token)': new RegExp(
    String.raw`github-copilot${SEP}(hosts|apps)\.json|\.copilot${SEP}(token|config\.json)`,
  ),
  'Cursor (cli-config.json, its keychain entries)': new RegExp(
    String.raw`cursor-(access|refresh)-token|\.cursor${SEP}(cli-config|auth)\.json`,
  ),
  'Kimi Code (.kimi credentials)': new RegExp(String.raw`\.kimi${SEP}credentials`),
  'MiniMax (mmx sign-in)': new RegExp(String.raw`\.mmx${SEP}|\.minimax${SEP}(auth|credentials|token)`),
  'A keychain read': /find-generic-password|keytar|CredRead|security\s+find-/,
};

/** Files that may name one, and why (prose for the person, never a path anything opens). */
const ALLOW: Readonly<Record<string, string>> = {
  'apps/cockpit/src/help/providersGuide.ts':
    'the guide tells the person where each maker keeps its own sign-in and to treat it like a password; nothing opens it',
};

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
    else if (EXTS.test(n) && !/\.test\.|\.spec\.|\.stories\.|\.d\.ts$/.test(n)) out.push(p);
  }
  return out;
}

/** The text without comments (line, block and Python). */
function code(text: string, file: string): string {
  let t = text.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  t = t.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1 ');
  if (file.endsWith('.py')) t = t.replace(/(^|\s)#[^\n]*/g, '$1').replace(/"""[\s\S]*?"""/g, ' ');
  return t;
}

const hits = (text: string): string[] =>
  Object.entries(KNOWN)
    .filter(([, re]) => re.test(text))
    .map(([what]) => what);

describe('no code path reads a plan’s sign-in', () => {
  const all = ROOTS.flatMap((r) => files(join(ROOT, r)));

  it('scans the code it is meant to, the Cockpit included', () => {
    expect(all.length).toBeGreaterThan(400);
    expect(all.some((f) => f.replaceAll('\\', '/').includes('apps/cockpit/src/'))).toBe(true);
    expect(
      all.some((f) => f.replaceAll('\\', '/').endsWith('services/core/src/fabric/plan-readings.ts')),
    ).toBe(true);
  });

  it('finds no known credential file or token store named anywhere', () => {
    const found: string[] = [];
    for (const f of all) {
      const rel = relative(ROOT, f).replaceAll('\\', '/');
      if (ALLOW[rel]) continue;
      const h = hits(code(readFileSync(f, 'utf8'), f));
      if (h.length) found.push(`${rel}: ${h.join(', ')}`);
    }
    expect(found).toEqual([]);
  });

  it('would catch each one, in either spelling, and lets a comment that says "never" through', () => {
    const bad = [
      "readFileSync(join(home, '.claude', '.credentials.json'))",
      "readFile(home + '/.codex/auth.json')",
      String.raw`readFile('C:\\Users\\me\\.codex\\auth.json')`,
      "join(home, '.gemini', 'oauth_creds.json')",
      "join(cfg, 'github-copilot/hosts.json')",
      "keychain.get('cursor-access-token')",
      "join(home, '.kimi/credentials')",
      "join(home, '.mmx/')",
      "execFile('security', ['find-generic-password'])",
    ];
    for (const b of bad) expect(hits(code(b, 'x.ts')), b).not.toEqual([]);
    expect(hits(code('// NVX Ancile never reads .codex/auth.json or .credentials.json', 'x.ts'))).toEqual([]);
  });
});
