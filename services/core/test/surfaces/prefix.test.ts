/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: surface_emit and the start of every request (CA6a)
 *  Ref      |  roadmap DI1, CA6 · spec DI3 §2.5
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The tool joins the tools block once, on purpose: its
 *           |  text is pinned in a golden file, so a changed
 *           |  description or schema is a reviewed change (accept with
 *           |  ANCILE_GOLDEN=update). After that nothing moves: two
 *           |  turns, and a turn that asks and is answered, leave the
 *           |  prefix guard with nothing to report, and the question,
 *           |  the guide and the answer are ordinary history.
 * ------------------------------------------------------------------
 */

import type { CachePrefixBreak, Message, Part } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrefixGuard } from '../../src/cache/prefix/guard';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { expectGolden, renderTools } from '../cache/prefix/wire';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const service = () =>
  new SurfaceService({
    store: new MemorySurfaceStore(),
    workspaceId: 'ws_1',
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: async () => true,
  });

const CALL = {
  kind: 'choices',
  spec: {
    ask: 'Which motion for the drawer?',
    options: [
      { id: 'slide', label: 'Slide in' },
      { id: 'fade', label: 'Fade' },
    ],
    default: 'slide',
  },
};

const chatCalls = () => h.provider.calls.filter((c) => c.req.tools?.length);

async function reply(thread: string, text: string, parent: string | null = null) {
  const sent = await h.send(thread, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}

describe('surface_emit in the tools block', () => {
  it('has its text pinned: a changed description or schema is a change someone accepts on purpose', async () => {
    h = await harness({ extraTools: [surfaceTool(service())] });
    const t = await h.newThread();
    await reply(t, '/say hello');
    const req = chatCalls().at(-1)?.req;
    expect(req?.tools?.map((x) => x.name)).toContain('surface_emit');
    expectGolden('tools-surface.txt', renderTools(req as never));
  });

  it('joins a thread that is already running at its next epoch, which the guard calls expected, and no break after', async () => {
    const breaks: CachePrefixBreak[] = [];
    h = await harness({ prefixGuard: new PrefixGuard({ onBreak: (b) => breaks.push(b) }) });
    const t = await h.newThread();
    const a = await reply(t, '/say first answer');
    // The release that adds the tool: it is registered while the thread runs.
    h.tools.register(surfaceTool(service()));
    const b = await reply(t, 'a second question', a.assistant_message_id);
    expect(breaks).toEqual([]);
    expect(
      chatCalls()
        .at(-1)
        ?.req.tools?.map((x) => x.name),
    ).not.toContain('surface_emit');
    // After a pause the epoch starts again, declares the tool, and the guard calls the change planned.
    h.clock.now += 86_400_000;
    const c = await reply(t, 'a third question', b.assistant_message_id);
    expect(
      chatCalls()
        .at(-1)
        ?.req.tools?.map((x) => x.name),
    ).toContain('surface_emit');
    expect(breaks.map((x) => [x.layer, x.expected])).toEqual([['tools', true]]);
    // And nothing moves again after it.
    await reply(t, 'a fourth question', c.assistant_message_id);
    expect(breaks).toHaveLength(1);
  });

  it('moves nothing after it is in: two turns and a turn that asks and is answered leave the guard silent', async () => {
    const breaks: CachePrefixBreak[] = [];
    h = await harness({
      prefixGuard: new PrefixGuard({ onBreak: (b) => breaks.push(b) }),
      extraTools: [surfaceTool(service())],
    });
    const t = await h.newThread();
    const a = await reply(t, '/say first answer');
    const b = await reply(t, `/tool surface_emit ${JSON.stringify(CALL)}`, a.assistant_message_id);
    await reply(t, 'a third question', b.assistant_message_id);
    expect(breaks).toEqual([]);
    // The call and its result are history now: the surface's block, not a drawn thing and no data.
    const msg = (await h.repo.getMessage(b.assistant_message_id)) as Message;
    const result = msg.parts.find(
      (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
    );
    expect(JSON.stringify(result?.result)).toContain('ancile-surface');
  });
});
