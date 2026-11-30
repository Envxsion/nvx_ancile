/**
 * ------------------------------------------------------------------
 *  Title    |  Undo from every engine's own entry point
 *  Ref      |  spec LB5 (item 3, "live" answers)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The checkpoints are taken where each engine really runs
 *           |  a tool: the tool registry for the built-in agent (a
 *           |  tool's own execute, through the same wrapper the
 *           |  conductor reaches), the file record Claude Code's live
 *           |  session calls, and the hooks the ACP live class and the
 *           |  lab mirror call. A read-only step makes no checkpoint, a
 *           |  step that fails still does, and what Undo cannot put back
 *           |  (a push, an install) is named.
 * ------------------------------------------------------------------
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRunStore } from '../../src/runs/store';
import type { ToolFileEvent } from '../../src/taskstate/files';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry, type ToolSpec } from '../../src/tools/registry';
import { wireUndo } from '../../src/undo/wire';

let root = '';
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function setup() {
  root = mkdtempSync(join(tmpdir(), 'undo-eng-'));
  const project = join(root, 'project');
  const workspace = join(root, 'ws');
  mkdirSync(project);
  mkdirSync(workspace);
  writeFileSync(join(project, 'a.txt'), 'one');
  const runs = new MemoryRunStore();
  const threads = new MemoryThreadRepo();
  for (const id of ['run_b', 'run_c', 'run_a'])
    await runs.create({
      id,
      kind: id === 'run_b' ? 'chat_turn' : id === 'run_c' ? 'claude_code' : 'engine',
      traceId: 't'.repeat(32),
      threadId: `thr_${id}`,
      messageId: `msg_${id}_a`,
      checkpoint: { input: { userMessageId: `msg_${id}` }, engineId: 'deepseek', model: 'fake' },
    });
  const tools = new ToolRegistry();
  const undo = wireUndo({
    dataDir: join(root, 'data'),
    tools,
    workspace: { dir: workspace },
    hostGuard: { guard: { diskLevel: () => 'ok' } },
    runStore: runs,
    threads,
  });
  return { project, workspace, tools, undo };
}

const tool = (over: Partial<ToolSpec> & Pick<ToolSpec, 'name' | 'action' | 'execute'>): ToolSpec => ({
  description: over.name,
  inputSchema: {},
  tier: 'gated',
  destructive: false,
  source: { kind: 'builtin' },
  resource: () => 'x',
  ...over,
});

describe('the built-in agent, through the tool registry', () => {
  it('takes a baseline before the first write and a checkpoint after each step, even a failing one', async () => {
    const t = await setup();
    const file = (name: string) => join(t.project, name);
    t.tools.register(
      tool({
        name: 'fs_write',
        action: 'fs.write',
        execute: async (a) => {
          const { path, text } = a as { path: string; text: string };
          writeFileSync(file(path), text);
          return 'ok';
        },
      }),
    );
    t.tools.register(
      tool({
        name: 'fs_read',
        action: 'fs.read',
        readOnly: true,
        execute: async () => 'read',
      }),
    );
    t.tools.register(
      tool({
        name: 'terminal_run',
        action: 'shell.exec',
        execute: async (a) => {
          writeFileSync(file('out.txt'), 'made by a command');
          if ((a as { fail?: boolean }).fail) throw new Error('exit 1');
          return 'done';
        },
      }),
    );
    t.tools.register(
      tool({
        name: 'git_push',
        action: 'git.push',
        execute: async () => 'pushed',
      }),
    );
    const scope = { project: { dir: t.project, roots: [t.project] } };
    const call = (name: string, args: unknown, callId: string) =>
      t.tools.get(name)?.execute(args, {
        idempotencyKey: callId,
        signal: new AbortController().signal,
        scope,
        callId,
        runId: 'run_b',
      });

    await call('fs_read', {}, 'c0'); // read-only: no baseline
    await call('fs_write', { path: 'a.txt', text: 'two' }, 'c1');
    await expect(call('terminal_run', { command: 'npm install left-pad', fail: true }, 'c2')).rejects.toThrow(
      'exit 1',
    );
    await call('git_push', {}, 'c3');

    const cover = await t.undo.service.covers('run_b');
    expect(cover.files.put_back + cover.files.removed).toBe(2); // a.txt put back, out.txt removed
    expect(cover.folders[0]?.steps.map((s) => `${s.call}:${s.files}`)).toEqual(['c1:1', 'c2:1', 'c3:0']);
    expect(cover.line).toContain('2 files put back.');
    expect(cover.line).toContain('1 push');
    expect(cover.line).toContain('npm install (node_modules)');

    const undone = await t.undo.service.undoRun('run_b');
    expect(undone.state).toBe('done');
    expect(readFileSync(file('a.txt'), 'utf8')).toBe('one');
    expect(() => readFileSync(file('out.txt'))).toThrow();
  });
});

describe("Claude Code's file record", () => {
  it('takes the baseline when the gate lets a write through and a checkpoint when the result arrives, Bash included', async () => {
    const t = await setup();
    const seen: string[] = [];
    const inner = {
      allowed: async (e: ToolFileEvent) => void seen.push(`allowed:${e.tool}`),
      denied: async (e: ToolFileEvent) => void seen.push(`denied:${e.tool}`),
      done: async (e: ToolFileEvent & { ok: boolean }) => void seen.push(`done:${e.tool}`),
      rewound: async () => 7,
    };
    const claude = t.undo.claudeFiles(inner);
    const ev = (tool: string, callId: string, input: unknown): ToolFileEvent & { ok: boolean } => ({
      runId: 'run_c',
      callId,
      tool,
      input,
      cwd: t.project,
      ok: true,
    });
    // A read changes nothing and makes no checkpoint.
    await claude.allowed(ev('Read', 'r1', { file_path: 'a.txt' }));
    await claude.done(ev('Read', 'r1', { file_path: 'a.txt' }));
    // A Bash step writes a file by shell, which Claude Code's own checkpoints do not cover.
    await claude.allowed(ev('Bash', 'b1', { command: 'echo hi > made.txt && git push origin main' }));
    writeFileSync(join(t.project, 'made.txt'), 'hi');
    writeFileSync(join(t.project, 'a.txt'), 'edited by bash');
    await claude.done(ev('Bash', 'b1', { command: 'echo hi > made.txt && git push origin main' }));
    expect(await claude.rewound()).toBe(7); // the record's other methods still work
    expect(seen).toEqual(['allowed:Read', 'done:Read', 'allowed:Bash', 'done:Bash']);

    const cover = await t.undo.service.covers('run_c');
    expect(cover.files.put_back + cover.files.removed).toBe(2);
    expect(cover.line).toContain('1 push');
    const undone = await t.undo.service.undoStep('run_c', 'b1');
    expect(undone.state).toBe('done');
    expect(readFileSync(join(t.project, 'a.txt'), 'utf8')).toBe('one');
  });
});

describe('ACP and native engines', () => {
  it('a baseline at the start of the turn and a checkpoint at each tool end, with a command named when it leaves', async () => {
    const t = await setup();
    await t.undo.engine.begin({ runId: 'run_a', folder: t.project, engineId: 'deepseek', model: 'fake' });
    writeFileSync(join(t.project, 'a.txt'), 'by the engine');
    await t.undo.engine.step({
      runId: 'run_a',
      folder: t.project,
      engineId: 'deepseek',
      call: 'tc1',
      tool: 'Run command',
      args: { command: 'pnpm install && curl -X POST https://example.com/hook -d x' },
    });
    const cover = await t.undo.service.covers('run_a');
    expect(cover.files.put_back).toBe(1);
    expect(cover.line).toContain('pnpm install (node_modules)');
    expect(cover.line).toContain('1 write to a web address');
    await t.undo.service.undoStep('run_a', 'tc1');
    expect(readFileSync(join(t.project, 'a.txt'), 'utf8')).toBe('one');
  });
});
