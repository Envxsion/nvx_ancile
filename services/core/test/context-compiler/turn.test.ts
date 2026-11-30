/**
 * ------------------------------------------------------------------
 *  Title    |  A turn's handle on the compiler: what it notes (M11)
 *  Ref      |  context-compiler/turn.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The two lines of a receipt that no note or passage
 *           |  makes: memory that was not read at all (a scope, or a
 *           |  private notebook, says no) and the task state added
 *           |  to a request; and that without a compiler the turn is
 *           |  the plain one, which writes nothing.
 *  How      |  ContextCompiler.turn() over a memory receipt store,
 *           |  the same object the conductor holds.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { ContextCompiler } from '../../src/context-compiler/service';
import { MemoryReceiptStore } from '../../src/context-compiler/store';
import { NO_CONTEXT, turnContext } from '../../src/context-compiler/turn';
import { DEFAULT_MEMORY_CONFIG } from '../../src/memory/service';
import { fakeModel } from '../gateway/fake-provider';

const facts = {
  threadId: 'thr_1',
  userMessageId: 'msg_u',
  assistantMessageId: 'msg_a',
  taskClass: 'chat.default',
};
const run = { id: 'run_1', traceId: 'trace_1' };

function compiler() {
  const store = new MemoryReceiptStore();
  return { store, c: new ContextCompiler({ store, types: DEFAULT_MEMORY_CONFIG.types }) };
}

describe('memory that was not read', () => {
  it('says a scope kept it out', async () => {
    const { c } = compiler();
    expect(await c.turn(facts, run).kept('memory', { private: false })).toBeNull();
    const r = await c.receipt('msg_a');
    expect(r?.items).toMatchObject([{ id: 'memory', included: false, reason: 'scope', source: 'Memory' }]);
    expect(r?.counts).toEqual({ included: 0, left_out: 1, by_reason: { scope: 1 } });
  });

  it('says a private notebook kept it out', async () => {
    const { c } = compiler();
    await c.turn(facts, run).kept('memory', { private: true });
    expect((await c.receipt('msg_a'))?.items[0]).toMatchObject({ reason: 'private' });
  });
});

describe('the task state', () => {
  it('is noted as recent work that went in, and handed back as it came', async () => {
    const { c } = compiler();
    const turn = c.turn(facts, run);
    // The model the memory was read for gives the receipt its window.
    turn.memory({ ...fakeModel('x', 'script'), context_window: 100_000 }, 'pinned');
    const text = 'Goal: finish the pump report. Next: check the seal figures.';
    expect(await turn.task(text)).toBe(text);
    const r = await c.receipt('msg_a');
    expect(r?.items).toMatchObject([{ id: 'task_state', section: 'recent', part: 'task', included: true }]);
    expect(r?.window).toBe(100_000);
  });

  it('writes nothing when there is none', async () => {
    const { c, store } = compiler();
    expect(await c.turn(facts, run).task('')).toBe('');
    expect(store.rows.size).toBe(0);
  });
});

describe('without a compiler', () => {
  it('the turn is the plain one: no hook on the memory, nothing noted, text handed back', async () => {
    const turn = turnContext(undefined, facts, run);
    expect(turn).toBe(NO_CONTEXT);
    expect(turn.memory({ ...fakeModel('x', 'script') }, 'pinned')).toBeUndefined();
    expect(await turn.task('state')).toBe('state');
    expect(await turn.kept('memory', { private: false })).toBeNull();
  });
});
