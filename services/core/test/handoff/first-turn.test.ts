/**
 * ------------------------------------------------------------------
 *  Title    |  CC5 item 2: a thread started from a pack, in M11's handoff mode
 *  Ref      |  CC5 · spec M11
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The first answer in a thread started from a handoff
 *           |  pack reads its memory in the compiler's handoff mode
 *           |  (recent work first), and the answer after it in the
 *           |  everyday mode. A thread that was not started from a
 *           |  pack never does.
 *  How      |  A real turn through the conductor, the real receipt
 *           |  route, and the real handoff service as the compiler's
 *           |  handoff hook (as wiring/m11.ts joins them).
 * ------------------------------------------------------------------
 */

import type { ContextReceipt, LoadPackResult } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Retriever } from '../../src/conductor/retrieval';
import type { HandoffService } from '../../src/handoff/service';
import { type Harness, harness } from '../support/harness';
import { packKit, turn, writeState } from './support';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const retriever: Retriever = {
  search: async () => ({
    hits: Array.from({ length: 4 }, (_, i) => ({
      kind: 'chunk' as const,
      chunk_id: `chk_${i}`,
      source_id: 'src_1',
      source_title: 'Pump manual',
      text: `Passage ${i}. The P-300 pump moves forty-two litres a minute.`,
      heading_path: ['Specs'],
      page: i + 1,
      char_start: 0,
      char_end: 60,
      score: 0.9 - i / 20,
      rerank_score: null,
      ranks: { vector: i, text: i },
    })),
    mode: 'hybrid',
    embedder: 'local/test',
    ms: 1,
  }),
};

const receiptOf = async (messageId: string) =>
  (await h.call<ContextReceipt>('GET', `/messages/${messageId}/context`)).body;

describe('the first answer of a thread started from a handoff pack', () => {
  it('is read in the handoff mode, and the next answer in the everyday one', async () => {
    let svc: HandoffService | undefined;
    h = await harness({
      taskState: {},
      memory: true,
      retriever,
      contextCompiler: {
        handoff: async (q) => (await svc?.firstTurnFromPack(q.threadId, q.headId)) ?? false,
      },
    });
    // Work in one thread, then a pack, then a new thread from it.
    const source = await h.newThread({ notebook_id: 'nbk_pumps' });
    const a = await turn(h, source, 'Size the P-300 pump');
    await writeState(h, a.run_id, [
      { kind: 'goal.set', payload: { text: 'Size the P-300 pump', source: 'person' }, trust: 'person' },
      { kind: 'next.set', payload: { text: 'Check the seal data' } },
    ]);
    const kit = packKit(h);
    svc = kit.service;
    const written = await kit.call<{ pack: { id: string } }>('POST', `/threads/${source}/handoff-packs`, {});
    const loaded = await kit.call<LoadPackResult>('POST', `/handoff-packs/${written.body.pack.id}/load`, {
      target: 'thread',
    });
    const fresh = loaded.body.thread_id as string;
    const head = (await h.repo.getThread(fresh))?.active_head_id ?? null;

    const first = await h.send(fresh, 'Start with the seal', { parent_id: head });
    await h.settle(first.run_id);
    const r1 = await receiptOf(first.assistant_message_id);
    expect(r1.mode).toBe('handoff');
    expect(r1.mode_reason).toBe('handoff');

    const second = await h.send(fresh, 'And the motor?', { parent_id: first.assistant_message_id });
    await h.settle(second.run_id);
    const r2 = await receiptOf(second.assistant_message_id);
    expect(r2.mode).toBe('balanced');
    expect(r2.mode_reason).toBe('default');
  });

  it('never applies to a thread that was not started from a pack', async () => {
    let svc: HandoffService | undefined;
    h = await harness({
      taskState: {},
      memory: true,
      retriever,
      contextCompiler: {
        handoff: async (q) => (await svc?.firstTurnFromPack(q.threadId, q.headId)) ?? false,
      },
    });
    svc = packKit(h).service;
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const sent = await h.send(t, 'How fast is the P-300 pump?');
    await h.settle(sent.run_id);
    expect((await receiptOf(sent.assistant_message_id)).mode).toBe('balanced');
  });
});
