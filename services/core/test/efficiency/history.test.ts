/**
 * RF1c: history without resending it. Snapshots are fixed length and made without a model; a message that points
 * back finds the right old turns; a short message looks nothing up; limits hold; and the turn's context carries
 * the lookup only after a summary replaced turns, and never inside the cached note.
 */
import { HISTORY_RULES, type ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import {
  RECALL_HEADER,
  recall,
  recallNote,
  type SnapshotSource,
  snapshotOf,
  snapshotsOf,
} from '../../src/efficiency/history';
import { MemoryBranchStore } from '../../src/threads/branches';
import { prepareTurnContext, substitute } from '../../src/threads/compact';
import type { MessageRecord } from '../../src/threads/repo';

const say = (id: string, role: 'user' | 'assistant', text: string, tools: string[] = []): SnapshotSource => ({
  id,
  role,
  parts: [{ type: 'text', text }, ...tools.map((tool) => ({ type: 'tool_call', tool }))],
});

const thread: SnapshotSource[] = [
  say(
    'm1',
    'user',
    'Can you set up the postgres migration for the invoices table with a unique index on number',
  ),
  say('m2', 'assistant', 'I added migration 0042 creating the invoices table and a unique index on number.', [
    'fs_write',
  ]),
  say('m3', 'user', 'Now the weather widget on the dashboard keeps flickering when the data refreshes'),
  say(
    'm4',
    'assistant',
    'The flicker came from re-mounting the widget on every refresh; I keyed it by city.',
    ['fs_edit'],
  ),
  say('m5', 'user', 'Thanks. Write the changelog entry.'),
];

describe('snapshots', () => {
  it('are fixed length however long the turn, and need no model', () => {
    const long = say('x', 'assistant', 'word '.repeat(5_000), ['a', 'b', 'c', 'd', 'e', 'f']);
    const s = snapshotOf(long);
    expect(s?.text.length).toBeLessThanOrEqual(HISTORY_RULES.snapshotChars);
    expect(s?.text).toMatch(/^Assistant: /);
    expect(s?.text).toMatch(/\[a, b, c, d\]$/);
  });

  it('keep tool names but never arguments or results', () => {
    const s = snapshotOf({
      id: 'x',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Done.' },
        { type: 'tool_call', tool: 'terminal_run', args: { command: 'echo secret-token' } } as never,
        { type: 'tool_result', result: 'sk-live-abcdef' } as never,
      ],
    });
    expect(s?.text).toBe('Assistant: Done. [terminal_run]');
  });

  it('skip a message with nothing in it, and a system message', () => {
    expect(snapshotOf({ id: 'a', role: 'user', parts: [] })).toBeNull();
    expect(snapshotOf({ id: 'a', role: 'system', parts: [{ type: 'text', text: 'hi' }] })).toBeNull();
  });
});

describe('recall', () => {
  const snaps = snapshotsOf(thread);

  it('finds the old turns a message points back at, in the order they were said', () => {
    const hits = recall(snaps, 'What did we do about the invoices migration and its unique index earlier?');
    expect(hits.map((h) => h.id)).toEqual(['m1', 'm2']);
    expect(recallNote(hits)).toMatch(new RegExp(`^${RECALL_HEADER.slice(0, 20)}`));
  });

  it('looks nothing up for a short message, or one that matches nothing', () => {
    expect(recall(snaps, 'yes please')).toEqual([]);
    expect(recall(snaps, 'Please summarise the quarterly revenue figures for the board')).toEqual([]);
    expect(recallNote([])).toBe('');
  });

  it('keeps to its limits on hits and tokens', () => {
    const many = snapshotsOf(
      Array.from({ length: 30 }, (_, i) =>
        say(`m${i}`, 'user', `the invoices migration step ${i} needs a unique index`),
      ),
    );
    const hits = recall(many, 'what was the invoices migration and unique index again');
    expect(hits.length).toBeLessThanOrEqual(HISTORY_RULES.maxHits);
    expect(hits.reduce((n, h) => n + Math.ceil(h.text.length / 4), 0)).toBeLessThanOrEqual(
      HISTORY_RULES.maxTokens,
    );
  });
});

describe('the turn', () => {
  const flash = {
    id: 'fake/flash',
    provider: 'fake',
    provider_model: 'x',
    display_name: 'Flash',
    via: 'direct',
    family: 'fake',
    context_window: 1_000_000,
    max_output: 8_000,
    capabilities: ['tools'],
    price: { input_per_mtok: 0.14, output_per_mtok: 0.28, cached_per_mtok: 0.0028 },
    enabled: true,
  } as ModelConfig;
  const msg = (i: number, text?: string): MessageRecord => ({
    id: `m${i}`,
    thread_id: 't',
    parent_id: i === 1 ? null : `m${i - 1}`,
    role: i % 2 ? 'user' : 'assistant',
    parts: [{ type: 'text', text: text ?? `line ${i}. `.repeat(1000) }],
    model_id: null,
    requested_model_id: null,
    status: 'complete',
    edit_of_id: null,
    provenance: {},
    usage: null,
    run_id: null,
    trace_id: 'x',
    created_at: '2026-10-07T00:00:00Z',
  });
  // 139 old turns (the first about an invoices migration) and a last message that points back at it.
  const long = (last: string) => [
    msg(
      1,
      'Set up the postgres migration for the invoices table with a unique index on number. '.repeat(300),
    ),
    ...Array.from({ length: 138 }, (_, i) => msg(i + 2)),
    msg(140, last),
  ];
  const rig = () => {
    let calls = 0;
    const deps = {
      registry: { chain: () => [flash] },
      gateway: {
        async *stream() {
          calls++;
          yield { type: 'model', modelId: 'fake/flash' };
          yield { type: 'chunk', chunk: { type: 'text', delta: 'A short summary of the work so far.' } };
          yield { type: 'chunk', chunk: { type: 'finish', usage: { inputTokens: 10, outputTokens: 5 } } };
        },
      },
      promptsDir: '.',
      branches: new MemoryBranchStore(),
    } as unknown as Parameters<typeof prepareTurnContext>[0];
    return { deps, calls: () => calls };
  };
  const turn = (messages: MessageRecord[], on: boolean) => ({
    threadId: 't',
    messages,
    userMessageId: `m${messages.length}`,
    model: flash,
    system: 800,
    memory: 0,
    tools: 2_000,
    retrieval: 0,
    planned: { on: true },
    history: { on },
  });

  it('looks the old turn up by snapshot after a summary replaced it, and asks no model for the lookup', async () => {
    const r = rig();
    const sub = await prepareTurnContext(
      r.deps,
      turn(long('What did we decide about the invoices migration and its unique index?'), true),
    );
    expect(sub.provenance?.recalled).toBeGreaterThan(0);
    expect(sub.recall).toContain('invoices');
    // The only model call was the summary itself, and the lookup is not inside the cached note.
    expect(r.calls()).toBe(1);
    expect(sub.note).not.toContain('invoices table');
  });

  it('adds nothing with its switch off, or for a message that points nowhere', async () => {
    const off = await prepareTurnContext(
      rig().deps,
      turn(long('What did we decide about the invoices migration and its unique index?'), false),
    );
    expect(off.recall).toBeUndefined();
    expect(off.provenance?.recalled).toBeUndefined();
    const elsewhere = await prepareTurnContext(
      rig().deps,
      turn(long('Please draft a haiku about autumn leaves falling'), true),
    );
    expect(elsewhere.recall).toBeUndefined();
  });

  it('has nothing to look up when no summary applies', async () => {
    const sub = substitute([], []);
    expect(sub.skipThrough).toBeNull();
    expect(sub.recall).toBeUndefined();
  });
});
