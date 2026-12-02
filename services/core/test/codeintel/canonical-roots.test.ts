/**
 * A project folder given by another spelling of it (a link to it, and on Windows its 8.3 short name) must work the
 * same as the real one. On a hosted Windows runner the temp folder is C:\Users\RUNNER~1\... while ast-grep and the
 * language servers report C:\Users\runneradmin\...; as text the two never match, so every result was "outside the
 * project folder", paths were shown whole instead of relative, and a rewrite was refused. The same is true of a link
 * (macOS's /var is a link to /private/var). Held, through the real search, rewrite and code tools: results are kept
 * and shown relative to the project; a rewrite is applied; the program is told the real folder; the gate sees the
 * real folder; and the workspace is held in its real spelling. Also the file in `file:line:column` for a Windows path.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodeBriefing, CodeRewritePlan } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { fileOfAt } from '../../src/codeintel/briefing';
import { CodeIntel } from '../../src/codeintel/service';
import { StructureCode } from '../../src/codeintel/structure';
import type { Project } from '../../src/codeintel/target';
import type { AncileConfig } from '../../src/config/load';
import type { Env } from '../../src/env';
import type { ToolScope } from '../../src/tools/registry';
import { buildToolbox } from '../../src/wiring/cd1a';
import { linkTo, shortNameOf } from '../support/spellings';

const FAKE = fileURLToPath(new URL('./fake-astgrep.mjs', import.meta.url));
const A = 'export function run(x) {\n  console.log(x);\n  return x;\n}\nconsole.log("done");\n';

let base: string;
let real: string;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'canon-roots-')));
  // A long name, so a short name differs from it on a Windows volume that makes them.
  real = join(base, 'a-project-with-a-long-name');
  mkdirSync(join(real, 'src'), { recursive: true });
  mkdirSync(join(real, 'lib'), { recursive: true });
  writeFileSync(join(real, 'src', 'a.ts'), A);
  writeFileSync(join(real, 'src', 'b.ts'), 'import { run } from "./a";\nrun(1);\nfoo(a, b);\n');
  writeFileSync(join(real, 'lib', 'c.ts'), 'foo(1);\n');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** The project folder as given: through a link, or by its short name (skipped where there is none). */
const SPELLINGS = ['a link to it', 'its Windows short name'] as const;
function given(kind: (typeof SPELLINGS)[number], ctx: TestContext): string {
  if (kind === 'a link to it') return linkTo(real, join(base, 'alias'));
  const short = shortNameOf(real);
  if (!short) return ctx.skip('this computer has no 8.3 short names');
  return short;
}

const scopeFor = (dir: string, roots: string[] = [dir]): ToolScope => ({
  workspaceId: 'w',
  notebookId: 'nb',
  project: { dir, roots },
});

type Gate = (file: string, scope?: ToolScope) => Promise<{ ok: true } | { ok: false; reason: string }>;

function structure(o: { gate?: Gate } = {}) {
  const s = new StructureCode({
    program: async () => ({ command: process.execPath, args: [FAKE], env: {} }),
    project: async (scope) => scope?.project ?? null,
    workDir: join(base, 'data', 'astgrep'),
    owned: { track: () => undefined, endOwner: () => undefined },
    ...(o.gate && { gateWrite: o.gate }),
  });
  return { s };
}

describe.each(SPELLINGS)('a project folder given as %s: search by structure', (kind) => {
  it('keeps what ast-grep finds, shows it relative to the project, and counts nothing as outside', async (ctx) => {
    const dir = given(kind, ctx);
    const { s } = structure();
    const b: CodeBriefing = await s.search(
      { pattern: 'foo($$$ARGS)', language: 'ts', path: 'src' },
      scopeFor(dir),
    );
    expect(b.items.map((i) => i.at)).toEqual(['src/b.ts:3']);
    expect(b.note).toBeNull();
    expect(b.items[0]?.handle).toBe('src/b.ts#L3-L3');
  });

  it('searches the whole project the same way', async (ctx) => {
    const dir = given(kind, ctx);
    const { s } = structure();
    const b = await s.search({ pattern: 'foo($$$ARGS)', language: 'ts' }, scopeFor(dir));
    expect(b.items.map((i) => i.at)).toEqual(['lib/c.ts:1', 'src/b.ts:3']);
    expect(b.note).toBeNull();
  });

  it('keeps a limited folder to its allowed part, given by the same spelling', async (ctx) => {
    const dir = given(kind, ctx);
    const { s } = structure();
    const b = await s.search({ pattern: 'foo($A)', language: 'ts' }, scopeFor(dir, [join(dir, 'lib')]));
    expect(b.items.map((i) => i.at)).toEqual(['lib/c.ts:1']);
  });

  it('applies a rewrite, and the gate is asked about the real file', async (ctx) => {
    const dir = given(kind, ctx);
    const asked: string[] = [];
    const { s } = structure({
      gate: async (file) => {
        asked.push(file);
        return { ok: true };
      },
    });
    const done: CodeRewritePlan = await s.rewrite(
      { pattern: 'console.log($A)', replacement: 'log($A)', language: 'ts' },
      scopeFor(dir),
    );
    expect(done.applied).toBe(true);
    expect(done.files.map((f) => f.at)).toEqual(['src/a.ts']);
    expect(readFileSync(join(real, 'src', 'a.ts'), 'utf8')).toContain('  log(x);');
    // The gate is given where the file really is, which is what the project it is compared with now says too.
    expect(asked).toEqual([join(real, 'src', 'a.ts')]);
  });
});

describe.each(SPELLINGS)('a project folder given as %s: the code tools', (kind) => {
  const intel = (project: Project) =>
    new CodeIntel({
      manager: { acquire: async () => ({ state: 'off', note: 'The TypeScript language server is off.' }) },
      project: async () => project,
      enabled: () => false,
    });

  it('lists the symbols of a file with its path relative to the project', async (ctx) => {
    const dir = given(kind, ctx);
    const b = await intel({ dir, roots: [dir] }).symbols({ path: 'src/a.ts' }, scopeFor(dir));
    expect(b.items.length).toBeGreaterThan(0);
    for (const i of b.items) {
      expect(i.at.startsWith('src/a.ts:')).toBe(true);
      expect(i.handle.startsWith('src/a.ts#L')).toBe(true);
    }
  });

  it('finds a definition by text with a relative path, and opens it by its handle', async (ctx) => {
    const dir = given(kind, ctx);
    const svc = intel({ dir, roots: [dir] });
    const found = await svc.definition({ path: 'src/b.ts', line: 1, symbol: 'run' }, scopeFor(dir));
    expect(found.items.map((i) => i.at)).toContain('src/a.ts:1');
    const opened = await svc.open({ handle: found.items[0]?.handle ?? '' }, scopeFor(dir));
    expect(opened.at.startsWith('src/a.ts:')).toBe(true);
    expect(opened.text).toContain('run');
  });
});

describe('the file in "file:line:column"', () => {
  it('takes a Windows path whole, drive colon included', () => {
    expect(fileOfAt('C:/Users/me/proj/src/a.ts:2:1')).toBe('C:/Users/me/proj/src/a.ts');
    expect(fileOfAt('C:\\proj\\a.ts:12')).toBe('C:\\proj\\a.ts');
  });

  it('takes a relative path, with or without a column', () => {
    expect(fileOfAt('src/a.ts:2:1')).toBe('src/a.ts');
    expect(fileOfAt('src/a.ts:2')).toBe('src/a.ts');
    expect(fileOfAt('src/a.ts')).toBe('src/a.ts');
  });
});

describe('the workspace folder', () => {
  it('is held in its real spelling, so the lab folder and every path an engine prints agree with it', async () => {
    const alias = linkTo(real, join(base, 'workspace-alias'));
    const env = { ANCILE_DATA_DIR: join(base, 'data'), ANCILE_WORKSPACE_DIR: join(alias, 'ws') } as Env;
    const cfg = { tools: { workspace_root: '/workspace' } } as unknown as AncileConfig;
    const { workspace } = await buildToolbox(env, cfg);
    expect(workspace.dir.toLowerCase()).toBe(join(real, 'ws').toLowerCase());
  });
});
