/**
 * ------------------------------------------------------------------
 *  Title    |  "Only this thread" memory stays in the thread
 *  Ref      |  live lab 14 Nov, scenario 23-memory-cross · plan row M5
 *  ID       |  core/test/memory
 * ------------------------------------------------------------------
 *  Purpose  |  A note the person says applies only to this thread is
 *           |  proposed to THREADS/<id>.md, never USER.md. The scope
 *           |  sanity check lowers a user-scope rule that names
 *           |  thread-only things.
 *  How      |  Fakes for the proposal sink, as in flows/flowtools.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { type FlowToolDeps, flowTools } from '../../src/flows/tools';
import type { CaptureCandidate } from '../../src/memory/capture';
import { detectExplicit } from '../../src/memory/explicit';
import { checkScope, wantsThreadOnly } from '../../src/memory/scopes';
import type { ToolScope, ToolSpec } from '../../src/tools/registry';

const signal = new AbortController().signal;

function setup() {
  const proposed: CaptureCandidate[] = [];
  const d = {
    propose: async (c: CaptureCandidate) => {
      proposed.push(c);
      return { status: 'proposed' };
    },
    notebookSlug: async () => 'kitchen',
  } as unknown as FlowToolDeps;
  const tool = flowTools(d).find((t) => t.name === 'memory_propose') as ToolSpec;
  return { proposed, tool };
}
const run = (tool: ToolSpec, args: unknown, scope: Partial<ToolScope>) =>
  tool.execute(args, { scope, signal, runId: 'run_1' } as never);

describe('thread-only wording', () => {
  it.each([
    'For this thread only: call the benchtop "the slab"',
    'just here, call it the slab',
    'only for this thread',
    'for this chat, use metric',
    'in this conversation only, keep answers short',
  ])('is read as thread scope: %s', (t) => expect(wantsThreadOnly(t)).toBe(true));
  it.each(['I prefer metric units', 'Call me Sam everywhere', 'Use the slab name in this notebook'])(
    'is not thread scope: %s',
    (t) => expect(wantsThreadOnly(t)).toBe(false),
  );
});

describe('memory_propose with a thread scope', () => {
  it('proposes to THREADS/<id>.md when the scope is thread', async () => {
    const { proposed, tool } = setup();
    await run(tool, { text: 'Call the benchtop "the slab"', scope: 'thread' }, { threadId: 'thr_1' });
    expect(proposed[0]?.targetPath).toBe('THREADS/thr_1.md');
    expect(proposed[0]?.provenance).toBe('tool_output');
  });

  it('moves a user-scope proposal to the thread when the wording says only this thread', async () => {
    const { proposed, tool } = setup();
    await run(
      tool,
      {
        text: 'Call the benchtop "the slab"',
        scope: 'user',
        why: 'They said this applies to this thread only',
      },
      { threadId: 'thr_1' },
    );
    expect(proposed[0]?.targetPath).toBe('THREADS/thr_1.md');
    expect(tool.resource?.({ scope: 'user', why: 'only for this thread', text: 'x' } as never)).toBe(
      'memory:propose/thread',
    );
  });

  it('keeps a plain user-scope proposal in USER.md', async () => {
    const { proposed, tool } = setup();
    await run(tool, { text: 'Prefers short answers', scope: 'user' }, { threadId: 'thr_1' });
    expect(proposed[0]?.targetPath).toBe('USER.md');
  });
});

describe('scope sanity check for thread-only things', () => {
  it('lowers a user-scope rule that names thread-only things', () => {
    const c = checkScope('For this thread only, call the benchtop the slab', 'user');
    expect(c.factor).toBeLessThan(1);
    expect(c.note).toMatch(/thread/i);
    expect(checkScope('Only for this chat, use metric units', 'notebook').factor).toBeLessThan(1);
  });
  it('leaves a thread-scope rule with that wording alone', () => {
    expect(checkScope('For this thread only, call the benchtop the slab', 'thread').factor).toBe(1);
  });
});

describe('"remember" with thread-only wording', () => {
  it('is for this thread, not the account', () => {
    expect(detectExplicit('Remember that the benchtop is called the slab, just for this thread')?.scope).toBe(
      'thread',
    );
    expect(detectExplicit('Remember that I like matt finishes')?.scope).toBe('user');
  });
});
