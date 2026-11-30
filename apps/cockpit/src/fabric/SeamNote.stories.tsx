/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the seam note when the source changes
 *  Ref      |  FB1, PS1 · DESIGN.md §7.2 · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one line a thread shows when the payment source
 *           |  changed: your limit, a cheaper model, a private
 *           |  notebook, a source failing mid-turn.
 *  How      |  The thread's own Parts, given a seam part as Core
 *           |  writes it (fabric/seams.ts).
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import { Parts } from '../thread/Parts';

const seam = (p: Partial<Extract<Part, { type: 'seam' }>>): Part => ({
  type: 'seam',
  kind: 'answered_by',
  from_model: 'claude-code/sonnet',
  to_model: 'claude-code/sonnet@credit',
  reason: 'limit',
  ...p,
});

function Thread({ parts }: { parts: Part[] }) {
  return (
    <div className="msg msg--assistant" style={{ padding: 12 }}>
      <Parts parts={parts} streaming={false} waiting={false} />
    </div>
  );
}

const seamStories = defineStories({
  id: 'fabric.seam',
  title: 'Seam note when the source changes',
  minTile: [320, 120],
  maturity: 'draft',
  meta: { layer: 1, intent: 'read', attention: 'none' },
  states: {
    loading: na('A seam is written once the next source starts; it never waits on anything.'),
    empty: na('A message with no source change has no seam line at all.'),
    error: na('A seam reports a change that worked; a chain that failed is an error card, not a seam.'),
    partial: (c) => (
      <Thread
        parts={[
          { type: 'text', text: c.hard ? c.str.paragraph : 'The first half of the answer, from the plan.' },
          seam({
            kind: undefined,
            reason: 'stream interrupted',
            from_source: 'claude.plan',
            to_source: 'key.openai',
            cause: 'failure',
            detail: 'Claude Max plan stopped answering, so OpenAI key carried on from here.',
          }),
          { type: 'text', text: 'And the rest, from the key.' },
        ]}
      />
    ),
    cancelled: na('A stopped turn leaves no seam: nothing took over.'),
    offline: na('The seam is part of the stored message; it reads the same with Core away.'),
    private: (c) => (
      <Thread
        parts={[
          // A private notebook only ever moves between its own machines: a GPU node on your network, then Ollama.
          seam({
            kind: undefined,
            from_model: 'node/qwen3-72b',
            to_model: 'ollama/llama3.3:70b',
            reason: 'stream interrupted',
            from_source: 'node',
            to_source: 'local',
            cause: 'failure',
            detail: 'Your GPU nodes stopped answering, so your own machines carried on from here.',
          }),
          { type: 'text', text: c.hard ? c.str.paragraph : 'An answer written on this computer.' },
        ]}
      />
    ),
    noKey: na('A seam only appears between two sources that both answered.'),
    overBudget: (c) => (
      <Thread
        parts={[
          seam({
            from_source: 'claude.plan',
            to_source: 'claude.credit',
            cause: 'limit',
            detail:
              'Claude Max plan reached your limit (80% of the weekly limit), so Included credit answers from here.',
          }),
          { type: 'text', text: c.hard ? c.str.paragraph : 'The answer, paid from the included credit.' },
        ]}
      />
    ),
    modelUnavailable: (c) => (
      <Thread
        parts={[
          seam({
            to_model: 'openai/gpt-5.5-mini',
            from_source: 'claude.plan',
            to_source: 'key.openai',
            cause: 'cheaper',
            detail:
              'Every way to pay for this model is at your limit, so GPT-5.5 mini, a cheaper model, answers.',
          }),
          { type: 'text', text: c.hard ? c.str.paragraph : 'A shorter answer from a cheaper model.' },
        ]}
      />
    ),
  },
});

export default seamStories;
