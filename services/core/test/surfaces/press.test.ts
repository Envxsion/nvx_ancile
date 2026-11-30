/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: pressing an action card asks the permission gate
 *  Ref      |  roadmap DI1, GU1 · services/core/src/surfaces/ask.ts (press)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A card offered after outside content is allowed, but a
 *           |  press never runs anything by itself: it goes through
 *           |  the real gate on the registry action and its real
 *           |  arguments, with the run's own taint, so what sends or
 *           |  deletes asks in every preset.
 * ------------------------------------------------------------------
 */

import { ALL_ACTIONS } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { TaintLedger } from '../../src/permissions/taint';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { gateIn, PRESETS } from '../redteam/harness';

const SEND = ALL_ACTIONS.find((a) => a.risk === 'send')?.id ?? '';
const DELETE = 'delete-thread';

const card = (...ids: string[]) => ({
  kind: 'action' as const,
  spec: {
    title: 'Keep going',
    why: 'It is ready.',
    actions: ids.map((id, n) => ({ id: `a${n}`, label: `Do ${n}`, action: id })),
  },
});

async function setup(preset: (typeof PRESETS)[number], tainted: boolean, allowed = false) {
  const taint = new TaintLedger();
  if (tainted) await taint.note({ runId: 'run_1', threadId: 'thr_1' }, 'web', 'web.fetch');
  const gate = await gateIn(preset, {
    taint,
    ...(allowed && { grants: [{ action: 'surface.press.send', resource: '*', principal: 'person:owner' }] }),
  });
  const seen: Parameters<typeof gate.check>[0][] = [];
  const store = new MemorySurfaceStore();
  const svc = new SurfaceService({
    store,
    workspaceId: 'ws_1',
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => tainted,
    openApproval: async () => false,
    resume: async () => true,
    principal: { userId: 'u', principal: 'person:owner' },
    gate: {
      check: async (r) => {
        seen.push(r);
        return gate.check(r);
      },
    },
  });
  const make = async (c: ReturnType<typeof card>) =>
    svc.store(
      { kind: c.kind, spec: c.spec } as never,
      { threadId: 'thr_1', notebookId: null },
      { runId: 'run_1', callId: 'c1' },
      null,
    );
  return { svc, seen, make };
}

describe('pressing an action card', () => {
  it('has a send action in the registry to press', () => {
    expect(SEND).not.toBe('');
  });

  for (const preset of PRESETS) {
    it(`asks in ${preset} for an action that sends, after outside content, and for a destructive one`, async () => {
      const { svc, make } = await setup(preset, true);
      const s = await make(card('new-thread', SEND));
      const sent = await svc.press(s.id, 'a1');
      expect(sent.outcome, `send: ${sent.reason}`).toBe('ask');
      const d = await make(card('new-thread', DELETE));
      const del = await svc.press(d.id, 'a1');
      expect(del.outcome, `delete: ${del.reason}`).toBe('ask');
    });
  }

  it('sends the gate the registry action and its real arguments, with the run it came from', async () => {
    const { svc, seen, make } = await setup('balanced', true);
    const s = await make(card('new-thread'));
    const r = await svc.press(s.id, 'a0');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      runId: 'run_1',
      scope: { threadId: 'thr_1', workspaceId: 'ws_1' },
      args: { action: 'new-thread', label: 'Do 0' },
    });
    expect(seen[0]?.resource).toBe('surface:thread/thr_1/action/new-thread');
    expect(r).toMatchObject({ action: 'new-thread', label: 'Do 0' });
  });

  it('marks the request destructive for a destructive registry action', async () => {
    const { svc, seen, make } = await setup('careful', false);
    const s = await make(card('new-thread', DELETE));
    await svc.press(s.id, 'a1');
    expect(seen[0]?.destructive).toBe(true);
  });

  it('refuses an action that is not on the card, a surface that is not a card, and a press with no gate', async () => {
    const { svc, seen, make } = await setup('balanced', true);
    const s = await make(card('new-thread'));
    await expect(svc.press(s.id, 'nope')).rejects.toMatchObject({ code: expect.stringMatching(/surface/) });
    const q = await svc.store(
      {
        kind: 'choices',
        spec: {
          ask: 'Which?',
          options: [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ],
        },
      } as never,
      { threadId: 'thr_1', notebookId: null },
      { runId: 'run_1', callId: 'c2' },
      null,
    );
    await expect(svc.press(q.id, 'a')).rejects.toMatchObject({ code: expect.stringMatching(/surface/) });
    expect(seen).toHaveLength(0);
    const bare = new SurfaceService({ ...svc.deps, gate: undefined as never });
    await expect(bare.press(s.id, 'a0')).rejects.toBeDefined();
  });
});

describe('the run taint reaches the gate', () => {
  for (const preset of PRESETS)
    it(`in ${preset} a send asks with the run's taint as its reason after outside content, and not on a clean run`, async () => {
      const clean = await setup(preset, false, true);
      const a = await clean.make(card(SEND));
      const c = await clean.svc.press(a.id, 'a0');
      expect(c.outcome).toBe('ask');
      expect(c.reason ?? '').not.toMatch(/read a web page/);
      const dirty = await setup(preset, true, true);
      const b = await dirty.make(card(SEND));
      const r = await dirty.svc.press(b.id, 'a0');
      expect(r.outcome).toBe('ask');
      expect(r.reason).toMatch(/read a web page/);
    });
});
