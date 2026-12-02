/**
 * CD1b item 3: `code_rewrite` through the real entry point: the tool registry, `permissions/decide`, then the tool,
 * against a real child process (the fake ast-grep, which answers with what each match would become and never writes).
 * Held: a rewrite asks like a file write and its approval shows every file with its changes; one patch is written
 * through the confined file write path, only if nothing changed since the preview and the gate agreed to every real
 * file; a file that changed since the preview, between the program's answer and the write, or that the gate refuses
 * (a protected file) stops the whole rewrite with nothing written; offsets that do not line up with the file, a file
 * outside the project folder, an edit that overlaps another, a file that is not UTF-8 and a rewrite with too many
 * places are refused, never done in part; accents and Windows line endings come out as they went in.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AncileError, CodeRewritePlan } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyByteEdits, StructureCode, type StructureDeps } from '../../src/codeintel/structure';
import { structureTools } from '../../src/codeintel/structure-tools';
import { decide } from '../../src/permissions/decide';
import { Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';
import { depsWith, req } from '../permissions/golden';

const FAKE = fileURLToPath(new URL('./fake-astgrep.mjs', import.meta.url));

let base: string;
let proj: string;
let ws: Workspace;
let log: string;

const write = (rel: string, text: string | Buffer) => {
  const p = join(proj, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, text);
  return p;
};
const read = (rel: string) => readFileSync(join(proj, rel), 'utf8');
const runs = (): { argv: string[]; cwd: string }[] =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

const A = 'export function run(x) {\n  console.log(x);\n  return x;\n}\nconsole.log("done");\n';
const B = 'import { run } from "./a";\nconsole.log(count);\n';
const C = '// café é\nconsole.log(z);\n';

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1b-rewrite-')));
  proj = join(base, 'proj');
  mkdirSync(proj, { recursive: true });
  ws = new Workspace(join(base, 'data', 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  log = join(base, 'sg.log');
  write('src/a.ts', A);
  write('src/b.ts', B);
  write('lib/c.ts', C);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

interface Setup {
  env?: Record<string, string>;
  deps?: Partial<StructureDeps>;
  roots?: string[];
}

function setup(o: Setup = {}) {
  const structure = new StructureCode({
    program: async () => ({
      command: process.execPath,
      args: [FAKE],
      env: { FAKE_ASTGREP_LOG: log, ...o.env },
    }),
    project: async (scope) => scope?.project ?? null,
    workDir: join(base, 'data', 'astgrep'),
    owned: { track: () => undefined, endOwner: () => undefined },
    ...o.deps,
  });
  const registry = new ToolRegistry();
  for (const t of structureTools({ structure, ws })) registry.register(t);
  const scope: ToolScope = {
    workspaceId: 'wsp_1',
    notebookId: 'nbk_1',
    project: { dir: proj, roots: o.roots ?? [proj] },
  };
  const dd = { ...depsWith([]), fs: ws.probe(), workspaceRoot: ws.root };
  const spec = registry.get('code_rewrite') as NonNullable<ReturnType<typeof registry.get>>;
  /** Through the gate, as the conductor does: does it ask? */
  const decideFor = async (args: Record<string, unknown>) => {
    const d = await decide(
      req(spec.action, spec.resource(args, scope), spec.tier, { destructive: spec.destructive, args }),
      dd,
    );
    return d.outcome === 'ask' ? { asked: true as const, tier: d.tier } : { asked: false as const };
  };
  const preview = (args: Record<string, unknown>) => spec.preview?.(args, scope) as Promise<CodeRewritePlan>;
  /** The same, once the person has said yes. */
  const approved = (args: Record<string, unknown>) =>
    spec.execute(args, {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope,
    }) as Promise<CodeRewritePlan>;
  return { structure, registry, spec, decideFor, preview, approved, scope };
}

const args = { pattern: 'console.log($A)', replacement: 'logger.info($A)', language: 'ts' };
const code = (e: unknown) => (e as AncileError).code;

describe('the tool is registered and asks like a file write', () => {
  it('is gated, offered to the lab and Claude Code, and the person is asked first', async () => {
    const s = setup();
    expect(s.spec).toMatchObject({
      name: 'code_rewrite',
      action: 'code.rewrite',
      tier: 'gated',
      destructive: false,
      offerToEngines: true,
    });
    expect(typeof s.spec.preview).toBe('function');
    expect(await s.decideFor(args)).toEqual({ asked: true, tier: 'gated' });
  });
});

describe('the preview shows every change per file and writes nothing', () => {
  it('lists each file with its count and its changes (line, before, after), and a sample as text', async () => {
    const s = setup();
    const p = await s.preview(args);
    expect(p.applied).toBe(false);
    expect(p.edits).toBe(4);
    expect(p.files.map((f) => [f.at, f.edits]).sort()).toEqual([
      ['lib/c.ts', 1],
      ['src/a.ts', 2],
      ['src/b.ts', 1],
    ]);
    const a = p.files.find((f) => f.at === 'src/a.ts');
    expect(a?.changes).toEqual([
      { line: 2, before: 'console.log(x);', after: 'logger.info(x);' },
      { line: 5, before: 'console.log("done");', after: 'logger.info("done");' },
    ]);
    expect(p.sample).toContain('src/a.ts');
    expect(p.sample).toContain('- console.log(x);');
    expect(p.sample).toContain('+ logger.info(x);');
    expect(p.sample.length).toBeLessThanOrEqual(2400);
    expect(read('src/a.ts')).toBe(A);
    expect(read('src/b.ts')).toBe(B);
  });

  it('lists only the first few changes of a file that has many, and counts them all', async () => {
    write('src/many.ts', 'console.log(1);\n'.repeat(20));
    const s = setup();
    const p = await s.preview({ ...args, path: 'src/many.ts' });
    expect(p.edits).toBe(20);
    expect(p.files[0]?.edits).toBe(20);
    expect(p.files[0]?.changes).toHaveLength(6);
  });

  it('runs ast-grep with the pattern and the replacement as one argument each, and never asks it to write', async () => {
    const s = setup();
    await s.preview({ pattern: '-U', replacement: '--update-all', language: 'ts' }).catch(() => undefined);
    const r = runs()[0];
    expect(r?.argv.slice(0, 5)).toEqual([
      'run',
      '--pattern=-U',
      '--rewrite=--update-all',
      '--lang=ts',
      '--json=stream',
    ]);
    expect(r?.argv).not.toContain('-U');
    expect(r?.argv).not.toContain('--update-all');
  });
});

describe('approved, it is one patch through the file write path', () => {
  it('changes every place in every file, and leaves other text as it was', async () => {
    const s = setup();
    const done = await s.approved(args);
    expect(done.applied).toBe(true);
    expect(done.edits).toBe(4);
    expect(read('src/a.ts')).toBe(
      'export function run(x) {\n  logger.info(x);\n  return x;\n}\nlogger.info("done");\n',
    );
    expect(read('src/b.ts')).toBe('import { run } from "./a";\nlogger.info(count);\n');
    // Offsets are bytes: the accents in front of the match do not move it.
    expect(read('lib/c.ts')).toBe('// café é\nlogger.info(z);\n');
  });

  it('keeps Windows line endings and a byte order mark', async () => {
    write('src/crlf.ts', '﻿console.log(a);\r\nconst k = 1;\r\nconsole.log(b);\r\n');
    const s = setup();
    await s.approved({ ...args, path: 'src/crlf.ts' });
    expect(read('src/crlf.ts')).toBe('﻿logger.info(a);\r\nconst k = 1;\r\nlogger.info(b);\r\n');
  });

  it('can be told to look in one folder only', async () => {
    const s = setup();
    await s.approved({ ...args, path: 'lib' });
    expect(read('lib/c.ts')).toContain('logger.info(z)');
    expect(read('src/a.ts')).toBe(A);
  });

  it('finds nothing left to change when it is run again', async () => {
    const s = setup();
    await s.approved(args);
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.rewrite_refused');
    expect((err as AncileError).detail).toMatch(/nothing to change/i);
  });
});

describe('nothing is written unless every check has passed', () => {
  it('refuses when a file changed since the preview, and writes nothing', async () => {
    const s = setup();
    await s.preview(args);
    appendFileSync(join(proj, 'src', 'b.ts'), "// someone else's edit\n");
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.file_changed');
    expect((err as AncileError).title).toMatch(/rewrite/);
    expect(read('src/a.ts')).toBe(A);
    expect(read('lib/c.ts')).toBe(C);
    expect(read('src/b.ts')).toContain("someone else's edit");
    expect(read('src/b.ts')).toContain('console.log(count)');
  });

  it('refuses when a file changes between the program’s answer and the write', async () => {
    let touched = false;
    const s = setup({
      deps: {
        gateWrite: async () => {
          // The gate is asked for each file before any is written: this is the moment someone else saves.
          if (!touched) {
            touched = true;
            appendFileSync(join(proj, 'src', 'b.ts'), '// late edit\n');
          }
          return { ok: true };
        },
      },
    });
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.file_changed');
    expect(read('src/a.ts')).toBe(A);
    expect(read('lib/c.ts')).toBe(C);
  });

  it('asks the gate for each real file, and one it refuses stops the whole rewrite', async () => {
    const asked: string[] = [];
    const s = setup({
      deps: {
        gateWrite: async (file) => {
          asked.push(file.replaceAll('\\', '/'));
          return file.endsWith('b.ts') ? { ok: false, reason: 'that file is protected' } : { ok: true };
        },
      },
    });
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.rewrite_refused');
    expect((err as AncileError).detail).toMatch(/src\/b\.ts: that file is protected/);
    expect(asked.map((f) => f.split('/').pop()).sort()).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect([read('src/a.ts'), read('src/b.ts'), read('lib/c.ts')]).toEqual([A, B, C]);
  });

  it('refuses offsets that do not line up with the file (it changed while ast-grep read it)', async () => {
    const s = setup({ env: { FAKE_ASTGREP_MODE: 'shift' } });
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.rewrite_refused');
    expect((err as AncileError).detail).toMatch(/does not line up/);
    expect([read('src/a.ts'), read('src/b.ts'), read('lib/c.ts')]).toEqual([A, B, C]);
  });

  it('refuses the whole rewrite when ast-grep reports a file outside the project folder, and never touches it', async () => {
    const other = join(base, 'other.ts');
    writeFileSync(other, 'console.log(q);\n');
    const s = setup({ env: { FAKE_ASTGREP_MODE: 'outside', FAKE_ASTGREP_OUTSIDE: other } });
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.rewrite_refused');
    expect((err as AncileError).detail).toMatch(/outside the project folder/);
    expect(readFileSync(other, 'utf8')).toBe('console.log(q);\n');
    expect(read('src/a.ts')).toBe(A);
  });

  it('refuses a file that is not UTF-8, so it is never rewritten through a lossy copy', async () => {
    write(
      'src/latin.ts',
      Buffer.concat([Buffer.from('// caf'), Buffer.from([0xe9]), Buffer.from('\nconsole.log(a);\n')]),
    );
    const s = setup();
    const err = await s.approved({ ...args, path: 'src/latin.ts' }).catch((e: unknown) => e);
    expect(code(err)).toBe('code.rewrite_refused');
    expect((err as AncileError).detail).toMatch(/UTF-8/);
    expect(readFileSync(join(proj, 'src', 'latin.ts')).includes(0xe9)).toBe(true);
  });

  it('refuses a rewrite that would change more places or files than it will, rather than doing part of it', async () => {
    const few = setup({ deps: { maxEdits: 3 } });
    const err = await few.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.rewrite_refused');
    expect((err as AncileError).detail).toMatch(/more than 3 places/);
    const fewFiles = setup({ deps: { maxFiles: 2 } });
    const err2 = await fewFiles.approved(args).catch((e: unknown) => e);
    expect(code(err2)).toBe('code.rewrite_refused');
    expect((err2 as AncileError).detail).toMatch(/more than 2 files/);
    expect([read('src/a.ts'), read('src/b.ts'), read('lib/c.ts')]).toEqual([A, B, C]);
  });

  it('refuses edits that overlap or that do not cover the code ast-grep said they would', () => {
    const buf = Buffer.from('foo(bar(1));\n');
    const edit = (start: number, end: number, text: string, replacement: string) => ({
      start,
      end,
      text,
      replacement,
    });
    const ok = applyByteEdits(buf, [edit(0, 11, 'foo(bar(1))', 'X')], 'a.ts');
    expect(ok.toString()).toBe('X;\n');
    const why = (edits: ReturnType<typeof edit>[]) => {
      try {
        applyByteEdits(buf, edits, 'a.ts');
      } catch (e) {
        return (e as AncileError).detail;
      }
      return 'no error';
    };
    expect(why([edit(0, 11, 'foo(bar(1))', 'X'), edit(4, 10, 'bar(1)', 'Y')])).toMatch(/overlap/);
    expect(why([edit(0, 11, 'something else', 'X')])).toMatch(/does not line up/);
    expect(why([edit(0, 99, 'foo(bar(1))', 'X')])).toMatch(/does not line up/);
  });
});

describe('scope, and what has to be on', () => {
  it('refuses a path outside the project folder before the program is started', async () => {
    const s = setup();
    const err = await s.approved({ ...args, path: '../outside' }).catch((e: unknown) => e);
    expect(code(err)).toBe('code.outside_project');
    expect(runs()).toEqual([]);
  });

  it('keeps a limited folder to its allowed part', async () => {
    const s = setup({ roots: [join(proj, 'lib')] });
    await s.approved(args);
    expect(read('lib/c.ts')).toContain('logger.info(z)');
    expect(read('src/a.ts')).toBe(A);
    expect(runs()[0]?.argv.at(-1)).toBe(realpathSync.native(join(proj, 'lib')));
  });

  it('says ast-grep is not turned on when there is no program', async () => {
    const s = setup({ deps: { program: async () => null } });
    const err = await s.approved(args).catch((e: unknown) => e);
    expect(code(err)).toBe('code.structure_off');
  });

  it('refuses an empty replacement, a replacement that is too long, and a language it does not know', async () => {
    const s = setup();
    expect(code(await s.approved({ ...args, replacement: '' }).catch((e: unknown) => e))).toBe(
      'code.bad_pattern',
    );
    expect(code(await s.approved({ ...args, replacement: 'x'.repeat(4001) }).catch((e: unknown) => e))).toBe(
      'code.bad_pattern',
    );
    expect(code(await s.approved({ ...args, language: 'klingon' }).catch((e: unknown) => e))).toBe(
      'code.bad_language',
    );
    expect(runs()).toEqual([]);
  });
});
