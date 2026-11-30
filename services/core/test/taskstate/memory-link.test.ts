/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: what a run proposed to memory
 *  Ref      |  spec RL1 (3.7, 6b) · services/core/src/memory/service.ts onRunProposal
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A run's task state remembers that the run proposed
 *           |  something to memory (the proposal's id, and the note and
 *           |  commit when it was applied), and the memory module stays
 *           |  the only writer of memory: the state holds ids only. A
 *           |  fault in the state never stops memory.
 * ------------------------------------------------------------------
 */
import type { Part } from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, harness } from '../support/harness';

describe('a run that proposed to memory', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness({ memory: true, taskState: {} });
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('holds the proposal id and the note and commit, and no text from the lesson', async () => {
    const parts: Part[] = [
      { type: 'tool_call', call_id: 'a', tool: 'fs_read', args: { path: '/workspace/Notes.txt' } },
      { type: 'tool_result', call_id: 'a', ok: false, result: 'ENOENT: no such file or directory' },
      { type: 'tool_call', call_id: 'b', tool: 'fs_read', args: { path: '/workspace/notes.txt' } },
      { type: 'tool_result', call_id: 'b', ok: true, result: 'hi' },
    ];
    const thread = await h.newThread();
    const r = await h.send(thread, 'read my notes');
    await h.settle(r.run_id);
    await h.memory?.settled();
    const turn = {
      threadId: thread,
      notebookId: null,
      userMessageId: r.user_message_id,
      assistantMessageId: r.assistant_message_id,
      runId: r.run_id,
      parts,
    };
    await h.memory?.afterTurn(turn);
    await h.memory?.afterTurn(turn);
    const row = await h.task?.log.get(r.run_id);
    expect(row?.state.memory_proposals.length).toBeGreaterThan(0);
    // The lesson was applied by memory itself, and the state names the note and the commit that did it.
    expect(row?.state.notes.length).toBeGreaterThan(0);
    expect(row?.state.notes[0]?.ref).toMatch(/^[0-9a-f]{7,40}$/);
    // (The thread's title is the goal until a refresh; that is the thread's own word, not the lesson's.)
    const log = JSON.stringify(
      (await h.task?.log.events(r.run_id))?.filter((e) => e.body.kind !== 'goal.set'),
    );
    expect(log).not.toMatch(/ENOENT|notes\.txt|read my notes/);
    // Proposals and notes alone do not make a plain chat show a Task tab.
    const view = await h.task?.service.view(thread, r.assistant_message_id);
    expect(view?.shown).toBe(false);
  });
});
