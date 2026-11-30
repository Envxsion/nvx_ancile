/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: a question with an image is rebuilt, and the guard sees it
 *  Ref      |  docs/prompt-caching.md (The prefix guard, Known gap)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A question with an image or a file has no stored sent
 *           |  form (the conductor stores one for text only), so the
 *           |  next turn rebuilds it from its parts without the
 *           |  context block that rode on it. This documents what the
 *           |  guard says about that today. It is a known gap, not a
 *           |  wanted behaviour: when a sent form is stored for such
 *           |  questions this test flips and should be rewritten to
 *           |  expect no break.
 * ------------------------------------------------------------------
 */
import type { CachePrefixBreak } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrefixGuard } from '../../../src/cache/prefix/guard';
import { type Harness, harness } from '../../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

describe('a question with an image', () => {
  it('is the one place the start of the next request moves without a new epoch', async () => {
    const breaks: CachePrefixBreak[] = [];
    h = await harness({ prefixGuard: new PrefixGuard({ onBreak: (b) => breaks.push(b) }) });
    const t = await h.newThread();
    const image = {
      type: 'image',
      url: 'data:image/png;base64,iVBORw0KGgo=',
      mime: 'image/png',
      caption: 'A pump on a bench.',
    };
    const a = await h.send(t, 'What is this?', {
      parts: [{ type: 'text', text: 'What is this?' }, image],
    });
    await h.settle(a.run_id);
    const b = await h.send(t, 'And the one next to it?', { parent_id: a.assistant_message_id });
    await h.settle(b.run_id);
    const c = await h.send(t, 'Thanks', { parent_id: b.assistant_message_id });
    await h.settle(c.run_id);
    // The turn after the image moved; the turn after that holds again.
    expect(breaks.map((x) => [x.layer, x.index, x.expected])).toEqual([['history', 0, false]]);
  });
});
