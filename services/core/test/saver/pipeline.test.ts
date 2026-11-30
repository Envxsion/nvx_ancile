/**
 * TX1: the Saver in the tool loop. A noisy result is folded for the model and kept whole for the person; the
 * handle opens the exact original lines; a file read twice is sent once; a tool the model keeps opening in
 * full is no longer folded; the cached start of the request does not move; source tools are never folded.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Message, Part, ThreadPath } from '@nvx/contracts';
import { SOURCE_TOOL_NAMES } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { toSdkMessages } from '../../src/gateway/convert';
import type { SaverMode } from '../../src/saver/fold';
import type { ToolSpec } from '../../src/tools/registry';
import { type Harness, harness } from '../support/harness';
import { FIXTURES } from './fixtures';

let h: Harness;
afterEach(async () => h?.close());

type ToolResult = Extract<Part, { type: 'tool_result' }>;

const fixture = (id: string) => FIXTURES.find((f) => f.id === id) as (typeof FIXTURES)[number];
/** 90 test files, one failing test, about 7 KB: over Balanced's 4 KB and under RL6's 16 KB. */
const RUN = fixture('vitest-three-failures').text;
const FIRST_FAIL = 'FAIL  src/auth/auth.test.ts > auth > rejects an expired token';

async function results(threadId: string): Promise<ToolResult[]> {
  const path = (await h.call<ThreadPath>('GET', `/threads/${threadId}/path`)).body;
  return (path.messages.at(-1) as Message).parts.filter((p): p is ToolResult => p.type === 'tool_result');
}

/** What the model was sent for tool results in its latest request. */
function sentToModel(): string[] {
  const req = h.provider.calls.at(-1)?.req;
  const sdk = toSdkMessages(req?.messages ?? [], { tools: true });
  return sdk.flatMap((m) =>
    m.role === 'tool'
      ? m.content.flatMap((c) =>
          c.type === 'tool-result'
            ? [c.output.type === 'json' ? JSON.stringify(c.output.value) : c.output.value]
            : [],
        )
      : [],
  );
}

async function open(mode: SaverMode) {
  h = await harness({ toolResults: { ids: () => 'rla_fixed' }, saver: { mode } });
  await writeFile(join(h.dir, 'test.log'), RUN);
  return h.newThread();
}

describe('folding in the tool loop', () => {
  it('Max sends the model the fold and keeps the whole result for the person', async () => {
    const t = await open('max');
    const sent = await h.send(t, '/tool fs_read {"path":"test.log"}');
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const [r] = await results(t);
    expect(JSON.stringify(r?.result)).toContain('auth > rejects an expired token');
    expect(r?.offloaded?.saver).toMatchObject({ kind: 'input_folding', parser: 'tests' });
    expect(r?.offloaded?.saver?.after_tokens).toBeLessThan((r?.offloaded?.saver?.before_tokens ?? 0) / 2);
    const [seen] = sentToModel();
    expect(seen).toContain('Saver folded a test run');
    expect(seen).toContain(FIRST_FAIL);
    expect(seen).toContain('src/auth/auth.test.ts:88');
    expect(seen).not.toContain('src/mod77/mod77.test.ts');
    // The fold is data, marked like any other tool result.
    expect(seen).toContain('<untrusted');
    expect(h.toolResults.rows.size).toBe(1);
  });

  it('Off sends everything whole, and Balanced folds only over 4 KB', async () => {
    let t = await open('off');
    await h.settle((await h.send(t, '/tool fs_read {"path":"test.log"}')).run_id);
    expect((await results(t))[0]?.offloaded).toBeUndefined();
    expect(sentToModel()[0]).toContain('src/mod77/mod77.test.ts');
    await h.close();

    t = await open('balanced');
    await writeFile(join(h.dir, 'small.log'), RUN.slice(0, 2_000));
    await h.settle((await h.send(t, '/tool fs_read {"path":"small.log"}')).run_id);
    expect((await results(t))[0]?.offloaded).toBeUndefined();
    const t2 = await h.newThread();
    await h.settle((await h.send(t2, '/tool fs_read {"path":"test.log"}')).run_id);
    expect((await results(t2))[0]?.offloaded?.saver?.kind).toBe('input_folding');
  });

  it('leaves a result no parser recognises as it was', async () => {
    const t = await open('max');
    const prose = Array.from(
      { length: 120 },
      (_, i) => `Committee note ${i}: reviewed without objection.`,
    ).join('\n');
    await writeFile(join(h.dir, 'notes.txt'), prose);
    await h.settle((await h.send(t, '/tool fs_read {"path":"notes.txt"}')).run_id);
    expect((await results(t))[0]?.offloaded).toBeUndefined();
    expect(sentToModel()[0]).toContain('Committee note 119');
  });

  it('the handle opens the exact original lines', async () => {
    const t = await open('max');
    const sent = await h.send(
      t,
      '/seq fs_read {"path":"test.log"}\ntool_result_fetch {"id":"rla_fixed","from_line":5,"lines":3}\ntool_result_fetch {"id":"rla_fixed","find":"rejects an expired token"}',
    );
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const rs = await results(t);
    const lines = RUN.split('\n');
    const fetched = (rs[1]?.result as { text: string } | undefined)?.text;
    expect(fetched).toBe([5, 6, 7].map((n) => `${n}: ${lines[n - 1]}`).join('\n'));
    expect((rs[1]?.result as { from_line: number; to_line: number } | undefined)?.to_line).toBe(7);
    // By search, too, from the same stored original.
    expect(JSON.stringify(rs[2]?.result)).toContain('rejects an expired token');
  });

  it('the same result folds to the same bytes, so the cached start does not move', async () => {
    const t = await open('max');
    await h.settle((await h.send(t, '/tool fs_read {"path":"test.log"}')).run_id);
    const first = sentToModel()[0];
    const t2 = await h.newThread();
    await h.settle((await h.send(t2, '/tool fs_read {"path":"test.log"}')).run_id);
    expect(sentToModel()[0]).toBe(first);
  });

  it('records what it saved on the request the model call goes out with', async () => {
    const t = await open('max');
    await h.settle((await h.send(t, '/tool fs_read {"path":"test.log"}')).run_id);
    const req = h.provider.calls.at(-1)?.req;
    expect(req?.saved?.input_folding).toBeGreaterThan(400);
    expect((req?.saved?.before_tokens ?? 0) - (req?.saved?.after_tokens ?? 0)).toBe(
      req?.saved?.input_folding,
    );
    await h.close();
    const off = await open('off');
    await h.settle((await h.send(off, '/tool fs_read {"path":"test.log"}')).run_id);
    expect(h.provider.calls.at(-1)?.req.saved).toBeUndefined();
  });
});

describe('read once', () => {
  it('sends a file the turn already read, unchanged, as a pointer', async () => {
    const t = await open('balanced');
    const notes = Array.from(
      { length: 80 },
      (_, i) => `Line ${i}: the pump curve is flat near the knee.`,
    ).join('\n');
    await writeFile(join(h.dir, 'notes.txt'), notes);
    await writeFile(join(h.dir, 'other.txt'), `${notes}\nand one more line`);
    const sent = await h.send(
      t,
      '/seq fs_read {"path":"notes.txt"}\nfs_read {"path":"notes.txt"}\nfs_read {"path":"other.txt"}',
    );
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const rs = await results(t);
    expect(rs[0]?.offloaded).toBeUndefined();
    expect(rs[1]?.offloaded?.saver).toMatchObject({ kind: 'read_once' });
    expect(rs[1]?.offloaded?.summary).toContain('Unchanged since your read at step 1');
    // A different file, or the same name with other content, is read in full.
    expect(rs[2]?.offloaded).toBeUndefined();
    const seen = sentToModel();
    expect(seen[1]).toContain('Unchanged since your read at step 1');
    expect(seen[0]).toContain('Line 79');
    const req = h.provider.calls.at(-1)?.req;
    expect(req?.saved?.read_once).toBeGreaterThan(0);
  });

  it('does nothing with Saver off', async () => {
    const t = await open('off');
    const notes = Array.from(
      { length: 80 },
      (_, i) => `Line ${i}: the pump curve is flat near the knee.`,
    ).join('\n');
    await writeFile(join(h.dir, 'notes.txt'), notes);
    const sent = await h.send(t, '/seq fs_read {"path":"notes.txt"}\nfs_read {"path":"notes.txt"}');
    await h.settle(sent.run_id);
    expect((await results(t))[1]?.offloaded).toBeUndefined();
  });
});

describe('backing off', () => {
  it('stops folding a tool the model opens three times in a turn, and says so once', async () => {
    const t = await open('max');
    await writeFile(join(h.dir, 'again.log'), RUN);
    const open1 = 'tool_result_fetch {"id":"rla_fixed","from_line":1,"lines":2}';
    const sent = await h.send(
      t,
      [
        'fs_read {"path":"test.log"}',
        open1,
        open1,
        open1,
        'fs_read {"path":"again.log"}',
        'fs_read {"path":"again.log"}',
      ]
        .map((l) => `${l}`)
        .join('\n')
        .replace(/^/, '/seq '),
    );
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const rs = await results(t);
    // The first read was folded; after three opens the next one for the same tool goes whole.
    expect(rs[0]?.offloaded?.saver?.kind).toBe('input_folding');
    expect(rs[4]?.offloaded).toBeUndefined();
    const warnings = (await h.eventsOf(sent.run_id)).filter(
      (e) => e.type === 'warning' && (e as { code?: string }).code === 'saver.backoff',
    );
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings[0])).toContain('fs_read');
  });
});

describe('what is never folded', () => {
  const evidence = (name: string): ToolSpec => ({
    name,
    description: 'Passages from sources, with their citations.',
    inputSchema: { type: 'object', properties: {} },
    action: 'sources.read',
    tier: 'auto',
    destructive: false,
    readOnly: true,
    source: { kind: 'builtin' },
    resource: () => 'sources:test',
    execute: async () => RUN,
  });

  it('source tools carry the evidence for citations and are sent whole', async () => {
    const name = SOURCE_TOOL_NAMES[0] as string;
    h = await harness({
      toolResults: { ids: () => 'rla_fixed' },
      saver: { mode: 'max' },
      extraTools: [evidence(name)],
    });
    const t = await h.newThread();
    await h.settle((await h.send(t, `/tool ${name} {}`)).run_id);
    expect((await results(t))[0]?.offloaded?.saver).toBeUndefined();
    expect(sentToModel()[0]).toContain('src/mod77/mod77.test.ts');
  });

  it('a tool’s own text result is folded like a file', async () => {
    h = await harness({
      toolResults: { ids: () => 'rla_fixed' },
      saver: { mode: 'max' },
      extraTools: [evidence('shell_run')],
    });
    const t = await h.newThread();
    await h.settle((await h.send(t, '/tool shell_run {}')).run_id);
    expect((await results(t))[0]?.offloaded?.saver?.parser).toBe('tests');
    expect(sentToModel()[0]).toContain(FIRST_FAIL);
  });
});
