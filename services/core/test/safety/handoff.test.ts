/**
 * ------------------------------------------------------------------
 *  Title    |  The need-to-know check at a handoff (SC4)
 *  Ref      |  SC34.md · docs/permissions.md (Taint and need to know)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What a handoff gives another model or engine is checked
 *           |  on its way out. You started it, so a trim or an ask
 *           |  both come back to you (ntk.ask) with the kinds found;
 *           |  "send anyway" hands it over as it is. Nothing is
 *           |  recorded on the thread until it goes.
 *  How      |  HandoverService over small fakes and the real
 *           |  NeedToKnow with a recorded decision model.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { Labels, MemoryLabelStore } from '../../src/safety/labels';
import { NeedToKnow } from '../../src/safety/needToKnow';
import { emptyState } from '../../src/taskstate/fold';
import { HandoverService } from '../../src/taskstate/handover';
import { fakeDecider } from './fakes';

function service(answer: number) {
  const state = {
    ...emptyState(),
    goal: { text: 'Pay the Acme invoice INV-77821 for 12,431.17', source: 'person' as const },
  };
  const row = {
    run_id: 'run_1',
    thread_id: 'th_s',
    notebook_id: 'nb_s',
    private: false,
    base_run_id: null,
    rev: 3,
    state,
  };
  const appended: unknown[] = [];
  const store = new MemoryLabelStore();
  store.rows.set('nb_s', { sensitive: true, check_own_text: false, larger_check: false });
  const ntk = new NeedToKnow({
    labels: new Labels({ store, isPrivate: async () => false, threadNotebook: async () => 'nb_s' }),
    decider: fakeDecider({ identifiers: answer }),
  });
  const svc = new HandoverService({
    service: { currentRow: async () => row } as never,
    log: {
      get: async () => row,
      append: async (_c: unknown, e: unknown) => {
        appended.push(e);
      },
      appendMany: async (_c: unknown, e: unknown[]) => {
        appended.push(...e);
      },
    } as never,
    settings: { get: async () => undefined, set: async () => undefined },
    thread: async () => ({ id: 'th_s', notebook_id: 'nb_s', title: 'Invoices' }),
    modelAllowed: async () => ({ ok: true, window: 100_000 }),
    summaryFor: async () => null,
    needToKnow: (i) => ntk.crossing(i),
  });
  return { svc, appended };
}

describe('a handoff from a Sensitive notebook', () => {
  it('to an engine: detail it does not need comes back to you; send anyway hands it over', async () => {
    const { svc, appended } = service(0.9);
    const err = await svc
      .handTo('run_1', 'claude_code', { cloud: true, cloudOk: true })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('ntk.ask');
    expect((err as AncileError).context).toMatchObject({ kinds: ['identifiers'] });
    expect(JSON.stringify((err as AncileError).hint)).not.toContain('INV-77821');
    expect(appended).toHaveLength(0);
    const out = await svc.handTo('run_1', 'claude_code', { cloud: true, cloudOk: true, sendAnyway: true });
    expect(out.harness).toBe('claude_code');
    expect(appended).toHaveLength(1);
  });

  it('to another model: checked before anything is recorded; clean text goes at once', async () => {
    const blocked = service(0.9);
    await expect(
      blocked.svc.handover('th_s', { model_id: 'anthropic/claude', run_id: 'run_1', rev: 3 }),
    ).rejects.toMatchObject({ code: 'ntk.ask' });
    expect(blocked.appended).toHaveLength(0);
    const clean = service(0.05);
    const r = await clean.svc.handover('th_s', { model_id: 'anthropic/claude', run_id: 'run_1', rev: 3 });
    expect(r.to).toBe('anthropic/claude');
    expect(clean.appended).toHaveLength(1);
  });

  it('a preview is never checked (nothing leaves)', async () => {
    const { svc } = service(0.99);
    const out = await svc.handTo('run_1', 'claude_code', { cloud: true, cloudOk: true, preview: true });
    expect(out.run_id).toBe('run_1');
  });
});
