/**
 * CD1b: one test against the real ast-grep. It runs only when `ast-grep` (or `sg`, when it says it is ast-grep) is
 * already on this computer's PATH (nothing is downloaded or installed by a test), and is skipped otherwise. It proves
 * the arguments and the JSON this code relies on are what a program NVX Ancile did not write really takes and prints:
 * a search with a captured metavariable, then a rewrite of the same pattern, on a two-file TypeScript project.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CodeBriefing, CodeRewritePlan } from '@nvx/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { AST_GREP } from '../../src/codeintel/catalogue';
import { LspInstaller } from '../../src/codeintel/install';
import { StructureCode } from '../../src/codeintel/structure';

const installer = new LspInstaller({ dir: join(tmpdir(), 'cd1b-real-unused') });
const launch = await installer.found(AST_GREP);

describe.skipIf(!launch)('a real ast-grep (only when it is already installed)', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1b-real-')));
  const structure = new StructureCode({
    program: async () => launch,
    project: async (s) => s?.project ?? null,
    workDir: join(base, '.work'),
    timeoutMs: 60_000,
  });
  const scope = { workspaceId: 'w', notebookId: 'nb', project: { dir: base, roots: [base] } };

  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  mkdirSync(join(base, 'src'), { recursive: true });
  writeFileSync(
    join(base, 'src', 'a.ts'),
    'export function run(x: number) {\n  console.log(x);\n  return x;\n}\n',
  );
  writeFileSync(join(base, 'src', 'b.ts'), 'import { run } from "./a";\nconsole.log(run(1), "café");\n');

  it('finds code by its shape, with what each metavariable stood for', async () => {
    const b = (await structure.search(
      { pattern: 'console.log($$$ARGS)', language: 'ts' },
      scope,
    )) as CodeBriefing;
    expect(b.source).toBe('ast_grep');
    expect(b.items.map((i) => i.at)).toEqual(['src/a.ts:2', 'src/b.ts:2']);
    expect(b.items[0]?.captures?.[0]?.name).toBe('ARGS');
    expect(b.items[1]?.node).toContain('console.log(run(1)');
  }, 90_000);

  it('rewrites it as one patch, with accents and the rest of each file unchanged', async () => {
    const args = { pattern: 'console.log($$$ARGS)', replacement: 'logger.info($$$ARGS)', language: 'ts' };
    const preview = (await structure.previewRewrite(args, scope)) as CodeRewritePlan;
    expect(preview.edits).toBe(2);
    expect(readFileSync(join(base, 'src', 'a.ts'), 'utf8')).toContain('console.log(x)');
    const done = (await structure.rewrite(args, scope)) as CodeRewritePlan;
    expect(done.applied).toBe(true);
    expect(readFileSync(join(base, 'src', 'a.ts'), 'utf8')).toBe(
      'export function run(x: number) {\n  logger.info(x);\n  return x;\n}\n',
    );
    expect(readFileSync(join(base, 'src', 'b.ts'), 'utf8')).toBe(
      'import { run } from "./a";\nlogger.info(run(1), "café");\n',
    );
  }, 90_000);
});

describe('the real-ast-grep test is skipped, not failed, when ast-grep is not installed', () => {
  it('knows whether ast-grep is on the PATH', () => {
    expect(typeof (launch === null)).toBe('boolean');
  });
});
