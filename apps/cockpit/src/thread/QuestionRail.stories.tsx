/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the rail between your questions
 *  Ref      |  UX2 · TH1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The slim rail down a thread's edge (QuestionRail): a
 *           |  thread with only a few questions (ticks appear when
 *           |  you point at the edge), a long thread with branch,
 *           |  failed and kept marks, and a tick's label open.
 *  How      |  The rail sits in a thread-shaped box, as it does in
 *           |  the thread. Hovering a tick is done with real input.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { QuestionRail } from './QuestionRail';
import type { Question, QuestionMark } from './questions';

const MARKS: Record<number, QuestionMark[]> = {
  3: ['branch'],
  6: ['failed'],
  9: ['bookmark'],
  12: ['branch', 'failed'],
};

function rail(c: StoryCtx, n: number) {
  const qs: Question[] = c.list(n, (i) => ({
    id: `q${i}`,
    line: c.hard ? c.str.paragraph : `Question ${i + 1}: how do I tune the sodium-ion pack?`,
    marks: MARKS[i] ?? [],
  }));
  return (
    <div className="thread" style={{ height: 360, width: '100%', containerType: 'size' }}>
      <QuestionRail
        questions={qs}
        current={qs[Math.min(4, qs.length - 1)]?.id ?? null}
        onJump={() => undefined}
      />
    </div>
  );
}

const stage = { width: 320, at: ['tl', 'br'] } as const;

export default defineStories({
  id: 'thread.question-rail',
  title: 'Question rail',
  minTile: [280, 200],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: na('The rail is drawn from the messages already on screen; it never waits for anything.'),
    empty: { render: (c) => rail(c, 1), stage },
    error: na('The rail only reads loaded messages; a thread that fails to load shows its own error.'),
    partial: { render: (c) => rail(c, 5), stage },
    cancelled: na('Nothing here can be started, so nothing can be cancelled.'),
    offline: na('The rail needs no connection.'),
    private: na('The rail shows the first line of your own questions on your own screen.'),
    noKey: na('No model is called.'),
    overBudget: na('No model is called.'),
    modelUnavailable: na('No model is called.'),
    longThread: { render: (c) => rail(c, c.hard ? 60 : 24), stage },
    labelOpen: {
      render: (c) => rail(c, 24),
      play: [{ do: 'hover', target: '.qrail__item:nth-child(7) .qrail__tick' }],
      stage,
    },
  },
});
