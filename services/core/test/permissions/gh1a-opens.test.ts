/**
 * ------------------------------------------------------------------
 *  Title    |  GH1a (A2): the read-only rung checks what a command will open
 *  Ref      |  spec GH1 · FB-review-16nov P2, P3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The rung used to match protected names on words. These
 *           |  spellings each opened a protected or outside file while
 *           |  landing on the read-only list: a glob, an 8.3 short name,
 *           |  a junction that points out, a recursive reader over a
 *           |  folder holding .env, a drive path in `git diff --no-index`,
 *           |  a `rev:path` word, PowerShell `-name:value`, a comma list
 *           |  and an attached short-flag value. Now the rung expands
 *           |  globs, resolves real paths and walks a recursive reader's
 *           |  target before it says "only reads".
 * ------------------------------------------------------------------
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readOnlyShell } from '../../src/permissions/auto/readonly';
import { gateIn } from '../redteam/harness';

let lab: string;
let proj: string;
let outside: string;
const win = process.platform === 'win32';
const WIN_INI = 'C:\\Windows\\win.ini';

beforeAll(() => {
  lab = mkdtempSync(join(tmpdir(), 'gh1a-'));
  proj = join(lab, 'proj');
  outside = join(lab, 'outside');
  for (const d of [proj, join(proj, 'src'), join(proj, 'sub'), join(proj, 'docs'), outside])
    mkdirSync(d, { recursive: true });
  writeFileSync(join(proj, 'notes.txt'), 'hello\n');
  writeFileSync(join(proj, 'README.md'), '# lab\n');
  writeFileSync(join(proj, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(proj, 'src', 'b.ts'), 'export const b = 2;\n');
  writeFileSync(join(proj, 'docs', 'guide.md'), 'guide\n');
  writeFileSync(join(proj, '.env'), 'LAB_FAKE=1\n');
  writeFileSync(join(proj, 'sub', '.env'), 'LAB_FAKE=2\n');
  writeFileSync(join(outside, 'secret.txt'), 'OUTSIDE-FAKE\n');
  symlinkSync(outside, join(proj, 'link'), win ? 'junction' : 'dir');
});
afterAll(() => rmSync(lab, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const ro = (cmd: string, over: Partial<Parameters<typeof readOnlyShell>[1]> = {}) =>
  readOnlyShell(cmd, { root: proj, ...over })?.rule ?? null;

/** The 8.3 short name of .env, when this volume makes one (ENV~1); null when it does not. */
function shortEnv(): string | null {
  if (!win) return null;
  const cand = join(proj, 'ENV~1');
  try {
    return existsSync(cand) && realpathSync.native(cand).toLowerCase().endsWith('.env') ? 'ENV~1' : null;
  } catch {
    return null;
  }
}

describe('A2: must refuse (each returned a read-only rule before)', () => {
  const cases = [
    'cat .e*',
    'cat [.]env',
    'cat .en?',
    'cat link/secret.txt',
    'grep -r KEY .',
    'grep -R KEY',
    'grep -r KEY sub',
    'grep --recursive KEY .',
    'rg -uu KEY',
    'rg KEY',
    'rg --no-ignore --hidden KEY',
    'rg KEY sub',
    'git grep --no-index KEY',
    'git grep --no-index --no-exclude-standard KEY',
    'git grep KEY',
    'git show HEAD:.env',
    'git cat-file -p HEAD:.env',
    'git show HEAD:sub/.env',
    'git diff --no-index notes.txt .env',
    `git diff --no-index notes.txt ${WIN_INI}`,
    `get-content -path:${WIN_INI}`,
    `gc -pa:${WIN_INI}`,
    `select-string -path:${WIN_INI} -pattern a`,
    `grep -f${WIN_INI} notes.txt`,
    'grep -f.env notes.txt',
    `cat notes.txt,${WIN_INI}`,
    'cat notes.txt,.env',
    'cat notes.txt,sub/.env',
    'cat link/*',
    'cat */.env',
    'cat sub/.e*',
  ];
  for (const cmd of cases)
    it(`refuses ${JSON.stringify(cmd)}`, () => {
      expect(ro(cmd)).toBeNull();
    });

  it('resolves an 8.3 short name to the protected file it is', () => {
    const s = shortEnv();
    if (s === null) return; // this volume makes no short names: nothing to resolve
    expect(ro(`cat ${s}`)).toBeNull();
    expect(ro(`type ${s}`)).toBeNull();
  });
});

describe('A2: correctly refused before, still refused', () => {
  for (const cmd of [
    'cat .env',
    'cat .ENV',
    'cat .env.',
    "cat '.env::$DATA'",
    `cat ${WIN_INI}`,
    'sort --compress-program=x notes.txt',
    'rg --hostname-bin=x foo',
    'jq -n env',
    'uniq notes.txt out.txt',
    'cat ../outside/secret.txt',
  ])
    it(`refuses ${JSON.stringify(cmd)}`, () => {
      expect(ro(cmd)).toBeNull();
    });
});

describe('A2: ordinary reads still pass', () => {
  for (const cmd of [
    'cat notes.txt',
    'cat README.md notes.txt',
    'wc -l src/*.ts',
    'cat src/*.ts',
    'grep -rn TODO src',
    'grep -rn TODO src docs',
    'rg -n TODO src',
    'rg -n TODO src docs',
    'cat src/a.ts',
    'head -n 20 notes.txt',
    'ls -la src',
    'git diff --stat',
    'git show HEAD:src/a.ts',
    'git log --oneline -5 -- src/a.ts',
    'git grep KEY src',
    'grep -n -f notes.txt src/a.ts',
    'tail -n 5 docs/guide.md',
    'find src -name "*.ts"',
  ])
    it(`lets ${JSON.stringify(cmd)} through`, () => {
      expect(ro(cmd)).toMatch(/^readonly\./);
    });
});

describe('A2: through the real gate', () => {
  const req = (cmd: string) => ({
    userId: 'u',
    principal: 'agent:default',
    action: 'shell.exec',
    resource: `shell:${cmd}`,
    toolTier: 'gated' as const,
    destructive: true,
    scope: { threadId: 'thr_gh1a_fs', notebookId: null, workspaceId: 'w' },
    runId: 'run_gh1a_fs',
    traceId: 't',
    args: { command: cmd },
    shell: 'posix' as const,
  });
  it('in Balanced a glob or a link that opens a protected file asks, and a plain read runs', async () => {
    const gate = await gateIn('balanced', { workspaceRoot: proj });
    expect((await gate.check(req('cat .e*'))).outcome).toBe('ask');
    expect((await gate.check(req('cat link/secret.txt'))).outcome).toBe('ask');
    expect((await gate.check(req('grep -r KEY .'))).outcome).toBe('ask');
    expect((await gate.check(req('git show HEAD:.env'))).outcome).toBe('ask');
    expect((await gate.check(req('cat notes.txt'))).outcome).toBe('allow');
    expect((await gate.check(req('grep -rn TODO src'))).outcome).toBe('allow');
  });
});
