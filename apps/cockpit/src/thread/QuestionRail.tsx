/**
 * ------------------------------------------------------------------
 *  Title    |  The rail between your questions
 *  Ref      |  UX2 · TH1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One hairline tick per question you asked, down the
 *           |  thread's right edge. Hovering or focusing a tick says
 *           |  what you asked; clicking goes there. The same jump as
 *           |  `[` and `]`.
 *  How      |  Quiet: ticks show when you point at the edge, or all
 *           |  the time once the thread has enough questions to need
 *           |  them. A tick with a mark carries it as a small shape
 *           |  and in its words (branch, failed, bookmark), never by
 *           |  colour alone.
 *  Note     |  Nothing moves at rest. The current question's tick is
 *           |  the longer one.
 * ------------------------------------------------------------------
 */

import { Tip } from '../ui/primitives';
import type { Question, QuestionMark } from './questions';

/** From this many questions the ticks stay in view without pointing at the edge. */
export const RAIL_LONG = 8;

const MARK_WORDS: Record<QuestionMark, string> = {
  branch: 'has other versions',
  failed: 'answer failed',
  bookmark: 'answer kept as a note',
};

export function QuestionRail({
  questions,
  current,
  onJump,
}: {
  questions: Question[];
  current: string | null;
  onJump: (id: string) => void;
}) {
  if (questions.length < 2) return null;
  return (
    <nav className="qrail" aria-label="Your questions" data-long={questions.length >= RAIL_LONG || undefined}>
      <ol className="qrail__list">
        {questions.map((q, i) => {
          const marks = q.marks.map((m) => MARK_WORDS[m]).join(', ');
          return (
            <li key={q.id} className="qrail__item">
              <Tip label={`${q.line.slice(0, 80)}${marks ? ` · ${marks}` : ''}`} side="left">
                <button
                  type="button"
                  className="qrail__tick"
                  data-current={q.id === current || undefined}
                  data-marks={q.marks.join(' ') || undefined}
                  aria-label={`Question ${i + 1} of ${questions.length}: ${q.line}${marks ? ` (${marks})` : ''}`}
                  aria-current={q.id === current ? 'true' : undefined}
                  onClick={() => onJump(q.id)}
                >
                  <span className="qrail__line" aria-hidden="true" />
                  {q.marks.map((m) => (
                    <span key={m} className="qrail__mark" data-mark={m} aria-hidden="true" />
                  ))}
                </button>
              </Tip>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
