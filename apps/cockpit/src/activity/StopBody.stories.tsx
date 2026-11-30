/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Stop everything
 *  Ref      |  RL1b · spec RL1 section 6 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The popover body in every state: asking before it
 *           |  stops, stopping, all stopped, partly stopped with the
 *           |  reasons, automations held, running nodes left alone,
 *           |  and Core not answering.
 *  How      |  StopBodyView is pure, so each state is props. Counts
 *           |  only; nothing here names a thread or notebook.
 * ------------------------------------------------------------------
 */

import type { StopAllPreview, StopAllResult } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import { StopBodyView, type StopBodyViewProps } from './StopBody';

const noop = () => undefined;
const preview = (over: Partial<StopAllPreview> = {}): StopAllPreview => ({
  items: [
    { kind: 'chat_turn', count: 3 },
    { kind: 'import', count: 1 },
  ],
  automations_running: 0,
  automations_held: false,
  nodes: [],
  nodes_known: true,
  ...over,
});
const result = (over: Partial<StopAllResult> = {}): StopAllResult => ({
  stopped: [
    { kind: 'chat_turn', count: 3 },
    { kind: 'import', count: 1 },
  ],
  failed: [],
  automations_held: true,
  nodes: [],
  took_ms: 180,
  ...over,
});

function body(over: Partial<StopBodyViewProps>) {
  return (
    <div className="stop-pop" style={{ position: 'static', width: '100%', maxWidth: 340 }}>
      <StopBodyView
        preview={preview()}
        result={undefined}
        stopping={false}
        failed={false}
        onStop={noop}
        onResume={noop}
        onNodes={noop}
        onDone={noop}
        {...over}
      />
    </div>
  );
}

const stage = { fill: true, at: ['centre', 'tl'] } as const;

export default defineStories({
  id: 'activity.stop-everything',
  title: 'Stop everything',
  minTile: [320, 240],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'high' },
  states: {
    loading: { render: () => body({ preview: undefined }), stage },
    empty: { render: () => body({ preview: preview({ items: [] }) }), stage },
    error: { render: () => body({ preview: undefined, failed: true }), stage },
    partial: {
      // Some stopped, one did not answer: the reason is in words.
      render: () =>
        body({
          preview: preview(),
          result: result({
            stopped: [{ kind: 'chat_turn', count: 2 }],
            failed: [
              {
                kind: 'agent',
                id: 'run_1',
                reason: 'It has not answered Stop yet. Ancile asks it again for a few seconds.',
              },
              {
                kind: 'embedding',
                id: null,
                reason: 'The knowledge service did not answer. Check Settings, Knowledge and memory.',
              },
            ],
          }),
        }),
      stage,
    },
    cancelled: na('Stopping is the cancel. Nothing is left to cancel after it.'),
    offline: { render: () => body({ preview: undefined, failed: true }), stage },
    private: na('Counts only: a private notebook is never named, so it looks the same.'),
    noKey: na('Stopping does not use a provider key.'),
    overBudget: na('Stopping does not spend anything.'),
    modelUnavailable: na('Stopping does not use a model.'),

    confirm: { render: () => body({}), stage },
    stopping: { render: () => body({ stopping: true }), stage },
    allStopped: { render: () => body({ result: result() }), stage },
    automationsHeld: {
      render: () => body({ preview: preview({ items: [], automations_held: true }) }),
      stage,
    },
    nodesRunning: {
      render: () =>
        body({
          preview: preview({ nodes: [{ id: 'n1', name: 'Large GPU', state: 'running' }] }),
        }),
      stage,
    },
    nodesUnknown: { render: () => body({ preview: preview({ nodes_known: false }) }), stage },
  },
});
