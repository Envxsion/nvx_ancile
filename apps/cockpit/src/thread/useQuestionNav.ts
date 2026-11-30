/**
 * ------------------------------------------------------------------
 *  Title    |  Moving between your questions
 *  Ref      |  UX2 · TH1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The thread's questions, the one you are on, and the one
 *           |  jump that `[`, `]`, the rail and the message menu share.
 *  How      |  `[` and `]` are single keys, so the key dispatcher
 *           |  leaves them alone while you type (keys/dispatch.ts).
 *           |  `goTo` is the thread's own jump (select, then scroll).
 * ------------------------------------------------------------------
 */

import { useMemo } from 'react';
import { useBinding } from '../keys/dispatch';
import type { MessageView } from '../lib/types';
import { currentQuestion, neighbour, type Question, type QuestionNav, questionsOf } from './questions';

export function useQuestionNav(
  messages: MessageView[],
  selected: string | null,
  kept: ReadonlySet<string>,
  goTo: (id: string) => void,
): { questions: Question[]; current: string | null; nav: QuestionNav } {
  const questions = useMemo(() => questionsOf(messages, kept), [messages, kept]);
  const current = currentQuestion(messages, questions, selected);
  const step = (dir: -1 | 1) => {
    const to = neighbour(messages, questions, selected, dir);
    if (to) goTo(to);
  };
  useBinding('question.prev', () => step(-1));
  useBinding('question.next', () => step(1));
  return {
    questions,
    current,
    nav: { has: (dir) => neighbour(messages, questions, selected, dir) !== null, go: step },
  };
}
