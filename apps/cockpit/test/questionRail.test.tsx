/**
 * ------------------------------------------------------------------
 *  Title    |  Moving between your questions
 *  Ref      |  UX2 · TH1
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  [ and ] jump to the previous and next of your own
 *           |  questions and do nothing while you type; the rail has
 *           |  one tick per question, marked for branches, failed
 *           |  answers and kept answers, and clicking one jumps.
 *  How      |  The real hook, rail and key dispatcher, over messages
 *           |  made by hand.
 * ------------------------------------------------------------------
 */

import * as Tooltip from '@radix-ui/react-tooltip';
import { act, fireEvent, render as plain, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installKeys } from '../src/keys/dispatch';
import type { MessageView } from '../src/lib/types';
import { QuestionRail } from '../src/thread/QuestionRail';
import { currentQuestion, neighbour, questionsOf } from '../src/thread/questions';
import { useQuestionNav } from '../src/thread/useQuestionNav';

const msg = (
  id: string,
  role: 'user' | 'assistant',
  text: string,
  over: Partial<MessageView> = {},
): MessageView => ({
  id,
  parentId: null,
  role,
  blocks: [],
  parts: [{ type: 'text', text }],
  modelId: null,
  createdAt: '2026-10-28T00:00:00Z',
  status: 'complete',
  ...over,
});

const THREAD: MessageView[] = [
  msg('q1', 'user', 'How do I prime the pump?\nMore detail'),
  msg('a1', 'assistant', 'Open the valve.'),
  msg('q2', 'user', 'And if it still fails?', { siblings: { index: 0, count: 2 } }),
  msg('a2', 'assistant', 'Check the seal.'),
  msg('q3', 'user', 'Try the other gauge', {}),
  msg('a3', 'assistant', '', { status: 'error', error: { title: 'No model', hint: 'Add one.' } }),
  msg('q4', 'user', 'Keep this one'),
  msg('a4', 'assistant', 'Kept answer.'),
];

const render = (ui: ReactNode) => plain(<Tooltip.Provider>{ui}</Tooltip.Provider>);

describe('questions', () => {
  it('lists only your own questions, with the first line and the marks', () => {
    const qs = questionsOf(THREAD, new Set(['a4']));
    expect(qs.map((q) => q.id)).toEqual(['q1', 'q2', 'q3', 'q4']);
    expect(qs[0]?.line).toBe('How do I prime the pump?');
    expect(qs.map((q) => q.marks)).toEqual([[], ['branch'], ['failed'], ['bookmark']]);
  });

  it('goes to the question before or after the one you are on, from an answer too', () => {
    const qs = questionsOf(THREAD);
    expect(currentQuestion(THREAD, qs, 'a2')).toBe('q2');
    expect(neighbour(THREAD, qs, 'a2', 1)).toBe('q3');
    expect(neighbour(THREAD, qs, 'a2', -1)).toBe('q1');
    expect(neighbour(THREAD, qs, 'q1', -1)).toBeNull();
    expect(neighbour(THREAD, qs, 'a4', 1)).toBeNull();
    // Nothing selected yet: ] starts at the first, [ at the last.
    expect(neighbour(THREAD, qs, null, 1)).toBe('q1');
    expect(neighbour(THREAD, qs, null, -1)).toBe('q4');
  });
});

function Harness({ start }: { start: string }) {
  const [selected, setSelected] = useState<string | null>(start);
  const { questions, current } = useQuestionNav(THREAD, selected, new Set(), setSelected);
  return (
    <div>
      <p data-testid="at">{selected}</p>
      <textarea aria-label="Message" />
      <QuestionRail questions={questions} current={current} onJump={setSelected} />
    </div>
  );
}

describe('the keys and the rail', () => {
  let off: () => void;
  beforeEach(() => {
    off = installKeys();
  });
  afterEach(() => off());

  const at = () => screen.getByTestId('at').textContent;

  it('] and [ jump between your questions', () => {
    render(<Harness start="a1" />);
    fireEvent.keyDown(document.body, { key: ']' });
    expect(at()).toBe('q2');
    fireEvent.keyDown(document.body, { key: ']' });
    expect(at()).toBe('q3');
    fireEvent.keyDown(document.body, { key: '[' });
    expect(at()).toBe('q2');
  });

  it('do nothing while you are typing', () => {
    render(<Harness start="a1" />);
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: ']' });
    fireEvent.keyDown(screen.getByLabelText('Message'), { key: '[' });
    expect(at()).toBe('a1');
  });

  it('stay where they are at the first and last question', () => {
    render(<Harness start="q1" />);
    fireEvent.keyDown(document.body, { key: '[' });
    expect(at()).toBe('q1');
  });

  it('draws one tick per question, says the marks in words, and a click jumps', () => {
    render(<Harness start="a1" />);
    const ticks = screen.getAllByRole('button', { name: /^Question \d of 4/ });
    expect(ticks).toHaveLength(4);
    expect(ticks[1]?.getAttribute('aria-label')).toContain('has other versions');
    expect(ticks[2]?.getAttribute('aria-label')).toContain('answer failed');
    expect(ticks[0]?.getAttribute('aria-current')).toBe('true');
    act(() => {
      fireEvent.click(ticks[3] as HTMLElement);
    });
    expect(at()).toBe('q4');
  });

  it('is not drawn for a thread with a single question', () => {
    render(<QuestionRail questions={questionsOf(THREAD.slice(0, 2))} current="q1" onJump={() => {}} />);
    expect(screen.queryByRole('navigation', { name: 'Your questions' })).toBeNull();
  });
});
