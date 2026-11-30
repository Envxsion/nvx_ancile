/**
 * TX1b: a folded output reopens for the life of the thread (not only the run that made it), a purged handle
 * says so, read-once reaches back over earlier answers, and the brief-answers rule is part of the frozen
 * system text, so the cached start of the request holds across turns.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Message, Part, ThreadPath } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { systemPrompt } from '../../src/conductor/context';
import { styleFor } from '../../src/saver/style';
import { type Harness, harness } from '../support/harness';
import { FIXTURES } from './fixtures';

let h: Harness;
afterEach(async () => h?.close());

type ToolResult = Extract<Part, { type: 'tool_result' }>;
const RUN = (FIXTURES.find((f) => f.id === 'vitest-three-failures') as (typeof FIXTURES)[number]).text;

async function lastResults(threadId: string): Promise<ToolResult[]> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return (path.messages.at(-1) as Message).parts.filter((p): p is ToolResult => p.type === 'tool_result');
}

/** The next message of a thread, on the end of the answer before it (the harness's send starts a branch). */
const then = (t: string, prev: { assistant_message_id: string }, text: string) =>
  h.send(t, text, { parent_id: prev.assistant_message_id });

async function open(mode: 'off' | 'balanced' | 'max') {
  h = await harness({ toolResults: { ids: () => 'rla_fixed' }, saver: { mode } });
  await writeFile(join(h.dir, 'test.log'), RUN);
  return h.newThread();
}

describe('reopening across the thread', () => {
  it('a later run of the same thread opens the handle an earlier run made', async () => {
    const t = await open('max');
    const first = await h.send(t, '/tool fs_read {"path":"test.log"}');
    await h.settle(first.run_id);
    const second = await then(t, first, '/tool tool_result_fetch {"id":"rla_fixed","from_line":1,"lines":2}');
    expect((await h.settle(second.run_id)).status).toBe('succeeded');
    const [r] = await lastResults(t);
    expect(r?.ok).toBe(true);
    const lines = RUN.split('\n');
    expect((r?.result as { text: string } | undefined)?.text).toBe(`1: ${lines[0]}\n2: ${lines[1]}`);
  });

  it('another thread cannot open it, and the answer is the plain one', async () => {
    const t = await open('max');
    await h.settle((await h.send(t, '/tool fs_read {"path":"test.log"}')).run_id);
    const other = await h.newThread();
    await h.settle(
      (await h.send(other, '/tool tool_result_fetch {"id":"rla_fixed","from_line":1,"lines":2}')).run_id,
    );
    const [r] = await lastResults(other);
    expect(r?.ok).toBe(false);
    expect(JSON.stringify(r)).toContain('not available');
  });

  it('a handle cleared by retention says so and suggests running the command again', async () => {
    const t = await open('max');
    const first = await h.send(t, '/tool fs_read {"path":"test.log"}');
    await h.settle(first.run_id);
    await h.toolResults.purge(new Date(Date.now() + 86_400_000));
    await h.settle(
      (await then(t, first, '/tool tool_result_fetch {"id":"rla_fixed","find":"expired"}')).run_id,
    );
    const [r] = await lastResults(t);
    expect(r?.ok).toBe(false);
    const said = JSON.stringify(r);
    expect(said).toContain('cleared after 7 days');
    expect(said).toContain('another thread or notebook');
    expect(said).toContain('Run the tool again');
  });
});

describe('read once over earlier answers', () => {
  const notes = Array.from({ length: 80 }, (_, i) => `Line ${i}: the pump curve is flat near the knee.`).join(
    '\n',
  );

  it('a file read in an earlier answer, unchanged, is pointed at', async () => {
    const t = await open('balanced');
    await writeFile(join(h.dir, 'notes.txt'), notes);
    const first = await h.send(t, '/tool fs_read {"path":"notes.txt"}');
    await h.settle(first.run_id);
    await h.settle((await then(t, first, '/tool fs_read {"path":"notes.txt"}')).run_id);
    const [r] = await lastResults(t);
    expect(r?.offloaded?.saver).toMatchObject({ kind: 'read_once' });
    expect(r?.offloaded?.summary).toContain('step 1 of an earlier answer');
  });

  it('a file that changed since is read in full', async () => {
    const t = await open('balanced');
    await writeFile(join(h.dir, 'notes.txt'), notes);
    const first = await h.send(t, '/tool fs_read {"path":"notes.txt"}');
    await h.settle(first.run_id);
    await writeFile(join(h.dir, 'notes.txt'), `${notes}\nand a new line`);
    await h.settle((await then(t, first, '/tool fs_read {"path":"notes.txt"}')).run_id);
    expect((await lastResults(t))[0]?.offloaded).toBeUndefined();
  });

  it('another thread never points at this thread’s read', async () => {
    const t = await open('balanced');
    await writeFile(join(h.dir, 'notes.txt'), notes);
    await h.settle((await h.send(t, '/tool fs_read {"path":"notes.txt"}')).run_id);
    const other = await h.newThread();
    await h.settle((await h.send(other, '/tool fs_read {"path":"notes.txt"}')).run_id);
    expect((await lastResults(other))[0]?.offloaded).toBeUndefined();
  });
});

describe('the brief-answers rule', () => {
  const dir = new URL('../../../../prompts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const base = { promptsDir: dir, model: undefined, tools: false, dated: false } as const;

  it('is in the system rules with Saver on and not with it off', async () => {
    const off = await systemPrompt({ ...base, brief: null });
    const bal = await systemPrompt({ ...base, brief: 'balanced' });
    const max = await systemPrompt({ ...base, brief: 'max' });
    expect(off).not.toContain('Brief answers');
    expect(bal).toContain('Brief answers (Saver).');
    expect(max).toContain('as short as it can be');
    // It names what it never touches.
    for (const w of ['code', 'commands', 'diffs', 'quoted text', 'error messages', 'citations', 'numbers'])
      expect(bal).toContain(w);
    // Everything before the rule is the rules Saver-off sends, byte for byte.
    expect(bal.startsWith(off)).toBe(true);
    expect(max.startsWith(off)).toBe(true);
  });

  it('is off for fact-checks, reviews and evidence', () => {
    expect(styleFor('max', 'chat.default')).toBe('max');
    expect(styleFor('balanced', 'chat.default')).toBe('balanced');
    for (const c of ['factcheck.judge', 'review.code', 'evidence.read', 'factcheck'])
      expect(styleFor('max', c)).toBeNull();
    expect(styleFor('off', 'chat.default')).toBeNull();
  });

  it('is the same system text on every turn of a thread, so the cached start holds', async () => {
    const t = await open('balanced');
    const one = await h.send(t, 'First question');
    await h.settle(one.run_id);
    const first = h.provider.calls.at(-1)?.req.system;
    await h.settle((await then(t, one, 'Second question')).run_id);
    const second = h.provider.calls.at(-1)?.req.system;
    expect(first).toContain('Brief answers (Saver).');
    expect(second).toBe(first);
  });

  it('Saver off sends no rule', async () => {
    const t = await open('off');
    await h.settle((await h.send(t, 'A question')).run_id);
    expect(h.provider.calls.at(-1)?.req.system).not.toContain('Brief answers');
  });
});
