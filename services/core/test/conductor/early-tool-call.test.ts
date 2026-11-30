/**
 * ------------------------------------------------------------------
 *  Title    |  A turn announces a drawing call before it is whole (GEN2)
 *  Ref      |  conductor/pipeline.ts · deltaBatcher.ts (early)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real turn (the harness, the run event log):
 *           |  a model's surface_emit call is announced with
 *           |  tool.call.started (and tool.call.args) before its
 *           |  tool.call, in that order, with the same call id; any
 *           |  other tool is not announced.
 *  How      |  The offline model streams the early chunks for a
 *           |  surface_emit call the way an adapter does.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it } from 'vitest';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

async function types(text: string) {
  h = await harness();
  const t = await h.newThread();
  const sent = await h.send(t, text, { parent_id: null });
  await h.settle(sent.run_id);
  return h.eventsOf(sent.run_id);
}

describe('a turn that draws', () => {
  it('writes tool.call.started, then tool.call.args, then tool.call, with one call id', async () => {
    const evs = await types('/tool surface_emit {"kind":"chart","spec":{"series":[]}}');
    const names = evs.map((e) => e.type).filter((n) => n.startsWith('tool.call'));
    expect(names).toEqual(['tool.call.started', 'tool.call.args', 'tool.call']);
    const [a, b, c] = evs.filter((e) => e.type.startsWith('tool.call'));
    expect(a).toMatchObject({ tool: 'surface_emit' });
    expect(String((b as { partial?: string }).partial)).toContain('"kind":"chart"');
    expect((a as { call_id: string }).call_id).toBe((c as { call_id: string }).call_id);
    expect((b as { call_id: string }).call_id).toBe((c as { call_id: string }).call_id);
  });

  it('announces nothing for another tool', async () => {
    const evs = await types('/tool fs_list {"path":"/workspace"}');
    expect(evs.map((e) => e.type)).toContain('tool.call');
    expect(evs.map((e) => e.type)).not.toContain('tool.call.started');
    expect(evs.map((e) => e.type)).not.toContain('tool.call.args');
  });
});
