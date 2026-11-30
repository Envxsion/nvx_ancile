/**
 * CD1a item 4 (LB7), the lab's half: when a lab run is over, the code files it changed are looked at by the language
 * server; errors are said in the answer and handed to the lab at its next turn, once. Through the real lab handler
 * (`labHandler`) with a fake engine and mirror, and the real errors check against a real child process (the fake
 * language server). Held: the errors are recorded and handed over; a clean run, a stopped one, a server that is off,
 * and a check that throws all leave the run exactly as it was; a restart does not hand them over twice.
 */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { labErrors, withLabErrors } from '../../src/codeintel/lab-errors';
import { LspManager } from '../../src/codeintel/manager';
import { CodeIntel } from '../../src/codeintel/service';
import { OwnedProcesses } from '../../src/guard/strays';
import { type LabCheckpoint, type LabDeps, labHandler, labPlace } from '../../src/lab/handler';
import type { RunContext, RunRecord } from '../../src/runs/engine';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));
const THREAD = 'thr_1';

let base: string;
const managers: LspManager[] = [];
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'cd1a-lab-')));
});
afterEach(async () => {
  for (const m of managers.splice(0)) await m.stopAll();
  await rm(base, { recursive: true, force: true });
});

function service(enabled = true) {
  const manager = new LspManager({
    programs: async () => ({ command: process.execPath, args: [FAKE] }),
    enabled: () => enabled,
    owned: new OwnedProcesses(),
    requestMs: 600,
    initMs: 4000,
    diagnosticsWaitMs: 1500,
  });
  managers.push(manager);
  return new CodeIntel({ manager, project: async (s) => s?.project ?? null, enabled: () => enabled });
}

function rig(opts: { codeErrors?: LabDeps['codeErrors']; status?: 'complete' | 'error' } = {}) {
  const lab = labPlace(
    { workspaceDir: join(base, 'workspace'), workspaceRoot: '/workspace' },
    THREAD,
  ).realDir;
  mkdirSync(join(lab, 'src'), { recursive: true });
  const settings: Record<string, unknown> = {};
  const prompts: string[] = [];
  const updates: Record<string, unknown>[] = [];
  let changes: { path: string; before: string | null; after: string | null }[] = [];
  const deps = {
    engine: {
      createSession: async () => ({ id: 'ses_1' }),
      prompt: async (_s: string, _d: string, text: string) => {
        prompts.push(text);
      },
      abort: async () => undefined,
    },
    mirror: {
      attach: async () => undefined,
      snapshot: () => [],
      markStarted: () => undefined,
      check: async () => undefined,
      wait: async () => ({
        status: opts.status ?? 'complete',
        parts: [],
        usage: { input: 0, output: 0, costUsd: 0 },
        promptMessageId: null,
      }),
      detach: async () => undefined,
    },
    repo: {
      getThread: async () => ({ id: THREAD, title: 'Lab', settings }),
      patchThread: async (_id: string, p: { settings?: Record<string, unknown> }) => {
        Object.assign(settings, p.settings ?? {});
      },
      updateMessage: async (_id: string, patch: Record<string, unknown>) => {
        updates.push(patch);
      },
    },
    workspaceDir: join(base, 'workspace'),
    workspaceRoot: '/workspace',
    undo: { begin: async () => undefined, step: async () => undefined, changes: async () => changes },
    ...(opts.codeErrors && { codeErrors: opts.codeErrors }),
  } as unknown as LabDeps;
  const run = (prompt: string, attempt = 0) => {
    const cp: LabCheckpoint = {
      v: 1,
      threadId: THREAD,
      workspaceId: 'w',
      messageId: 'msg_1',
      prompt,
      sessionId: null,
      promptMessageId: null,
    };
    const record = { id: 'run_1', traceId: 't', attempt, checkpoint: cp } as unknown as RunRecord;
    const ctx = {
      run: record,
      events: { append: async () => undefined },
      signal: new AbortController().signal,
      checkpoint: async (s: unknown) => {
        record.checkpoint = s as never;
      },
      once: async (_n: number, _k: string, _i: unknown, effect: () => Promise<unknown>) => effect(),
    } as unknown as RunContext;
    return labHandler(deps).execute(ctx);
  };
  return {
    lab,
    settings,
    prompts,
    updates,
    run,
    setChanges: (c: typeof changes) => {
      changes = c;
    },
  };
}

const BAD = 'const y: number = "s"; // ERROR: Type string is not assignable to number\n';
const lastProvenance = (updates: Record<string, unknown>[]) =>
  (updates.at(-1)?.provenance ?? {}) as { lab?: { errors?: { errors: number; files: number } } };

describe('the errors a lab run leaves', () => {
  it('are said in the answer, kept for the next turn, and handed over once', async () => {
    const r = rig({ codeErrors: (dir, files) => labErrors(service(), dir, files) });
    writeFileSync(join(r.lab, 'src', 'e.ts'), BAD);
    r.setChanges([{ path: 'src/e.ts', before: null, after: BAD }]);
    expect(await r.run('Add a field')).toEqual({ kind: 'done' });
    expect(lastProvenance(r.updates).lab?.errors).toEqual({ errors: 1, files: 1 });
    expect(String(r.settings.lab_errors)).toContain('src/e.ts:1:1  Type string is not assignable to number');
    expect(String(r.settings.lab_errors)).toMatch(/Fix these first, or say why they stay/);
    // The next turn starts with the errors, then the person's words, and the note is cleared.
    r.setChanges([]);
    await r.run('Now add a test');
    const sent = r.prompts.at(-1) ?? '';
    expect(sent.startsWith('Your last run left an error in a file it changed:')).toBe(true);
    expect(sent).toContain('Now add a test');
    expect(r.settings.lab_errors).toBe('');
    // A third turn is not told again.
    await r.run('And a docs line');
    expect(r.prompts.at(-1)).toBe('And a docs line');
  });

  it('are not handed over a second time when a run is picked up again after a restart', async () => {
    const r = rig({ codeErrors: async () => null });
    r.settings.lab_errors = 'Your last run left an error in a file it changed:\nsrc/e.ts:1:1  boom';
    await r.run('Carry on', 1);
    expect(r.prompts.at(-1)).toBe('Carry on');
  });

  it('say nothing for a clean run, a file no server covers, or a server that is off', async () => {
    const clean = rig({ codeErrors: (dir, files) => labErrors(service(), dir, files) });
    writeFileSync(join(clean.lab, 'src', 'ok.ts'), 'export const ok = 1;\n');
    clean.setChanges([{ path: 'src/ok.ts', before: null, after: 'x' }]);
    expect(await clean.run('Tidy')).toEqual({ kind: 'done' });
    expect(clean.settings.lab_errors).toBeUndefined();
    expect(lastProvenance(clean.updates).lab?.errors).toBeUndefined();

    const md = rig({ codeErrors: (dir, files) => labErrors(service(), dir, files) });
    writeFileSync(join(md.lab, 'notes.md'), BAD);
    md.setChanges([{ path: 'notes.md', before: null, after: BAD }]);
    await md.run('Write notes');
    expect(md.settings.lab_errors).toBeUndefined();

    const off = rig({ codeErrors: (dir, files) => labErrors(service(false), dir, files) });
    writeFileSync(join(off.lab, 'src', 'e.ts'), BAD);
    off.setChanges([{ path: 'src/e.ts', before: null, after: BAD }]);
    await off.run('Add a field');
    expect(off.settings.lab_errors).toBeUndefined();
  });

  it('never fail the run: a check that throws leaves it done, and a stopped or failed run is not checked', async () => {
    const broken = rig({
      codeErrors: async () => {
        throw new Error('the check broke');
      },
    });
    broken.setChanges([{ path: 'src/e.ts', before: null, after: BAD }]);
    expect(await broken.run('Add a field')).toEqual({ kind: 'done' });
    expect(broken.settings.lab_errors).toBeUndefined();

    let asked = 0;
    const failed = rig({
      status: 'error',
      codeErrors: async () => {
        asked++;
        return null;
      },
    });
    failed.setChanges([{ path: 'src/e.ts', before: null, after: BAD }]);
    await failed.run('Add a field');
    expect(asked).toBe(0);
  });

  it('are looked for in at most five files, eight errors each', async () => {
    const svc = service();
    const lab = join(base, 'many');
    mkdirSync(lab, { recursive: true });
    const files = Array.from({ length: 7 }, (_, i) => `f${i}.ts`);
    for (const f of files)
      writeFileSync(
        join(lab, f),
        `${Array.from({ length: 12 }, (_, i) => `const v${i}: number = "s"; // ERROR: wrong ${i}`).join('\n')}\n`,
      );
    const found = await labErrors(svc, lab, files);
    expect(found?.files).toBe(5);
    expect(found?.errors).toBe(60);
    expect(found?.text.split('\n').filter((l) => /^f\d\.ts:/.test(l))).toHaveLength(40);
    expect(found?.text).toContain('(4 more in that file)');
  });
});

describe('putting the errors before the next prompt', () => {
  it('prefixes once, and leaves the prompt alone when there is nothing', () => {
    expect(withLabErrors('Go on', 'Your last run left an error.')).toBe(
      'Your last run left an error.\n\nGo on',
    );
    expect(withLabErrors('Go on', '')).toBe('Go on');
    expect(withLabErrors('Go on', undefined)).toBe('Go on');
  });
});
