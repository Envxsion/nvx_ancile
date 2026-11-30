/**
 * ------------------------------------------------------------------
 *  Title    |  Your questions in a thread
 *  Ref      |  UX2 · TH1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which messages are your own questions, how each is
 *           |  marked, and which one is before or after the one you
 *           |  are on. The rail (QuestionRail.tsx), the `[` and `]`
 *           |  keys and the message menu all ask this one place.
 *  How      |  A question is a message of yours that is not a Claude
 *           |  Code row. Marks: branch (it, or its answer, has other
 *           |  versions), failed (its answer stopped with an error),
 *           |  bookmark (its answer was kept as a note).
 *  Note     |  Only messages that are loaded count: an earlier page
 *           |  adds its questions when it arrives.
 * ------------------------------------------------------------------
 */

import { createContext } from 'react';
import type { MessageView } from '../lib/types';

export type QuestionMark = 'branch' | 'failed' | 'bookmark';

export interface Question {
  id: string;
  /** The first line of what you asked, for the tick's label. */
  line: string;
  marks: QuestionMark[];
}

const FIRST_LINE = 80;

function firstLine(m: MessageView): string {
  const text = (m.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  const line =
    text
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? 'Your question';
  return line.length > FIRST_LINE ? `${line.slice(0, FIRST_LINE - 1)}…` : line;
}

/** The answer that follows a question: the next row that is not a folded tool result. */
function answerOf(messages: MessageView[], i: number): MessageView | undefined {
  for (let j = i + 1; j < messages.length; j++) {
    const m = messages[j];
    if (!m || m.folded) continue;
    return m.role === 'assistant' && !m.cc ? m : undefined;
  }
  return undefined;
}

/** `kept` holds the ids of messages whose text was saved as a note. */
export function questionsOf(messages: MessageView[], kept: ReadonlySet<string> = new Set()): Question[] {
  const out: Question[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || m.cc || m.folded) return;
    const answer = answerOf(messages, i);
    const marks: QuestionMark[] = [];
    if ((m.siblings?.count ?? 1) > 1 || (answer?.siblings?.count ?? 1) > 1) marks.push('branch');
    if (answer && (answer.status === 'error' || answer.error)) marks.push('failed');
    if (answer && kept.has(answer.id)) marks.push('bookmark');
    out.push({ id: m.id, line: firstLine(m), marks });
  });
  return out;
}

/** The question the message belongs to: itself when it is one, else the last question before it. */
export function currentQuestion(
  messages: MessageView[],
  questions: Question[],
  from: string | null,
): string | null {
  if (!from) return null;
  const ids = new Set(questions.map((q) => q.id));
  for (let i = messages.findIndex((m) => m.id === from); i >= 0; i--) {
    const m = messages[i];
    if (m && ids.has(m.id)) return m.id;
  }
  return null;
}

/**
 * The question to go to from `from` (the message you are on, or none): the one before or after the
 * question `from` belongs to. With nothing selected, `]` goes to the first and `[` to the last.
 */
export function neighbour(
  messages: MessageView[],
  questions: Question[],
  from: string | null,
  dir: -1 | 1,
): string | null {
  if (!questions.length) return null;
  const cur = currentQuestion(messages, questions, from);
  const at = cur ? questions.findIndex((q) => q.id === cur) : -1;
  if (at < 0) return (dir > 0 ? questions[0] : questions[questions.length - 1])?.id ?? null;
  return questions[at + dir]?.id ?? null;
}

/** What the message menu needs (menus/bindings/message.ts). */
export interface QuestionNav {
  has: (dir: -1 | 1) => boolean;
  go: (dir: -1 | 1) => void;
}

export const QuestionNavContext = createContext<QuestionNav | null>(null);
