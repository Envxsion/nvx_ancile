/**
 * ------------------------------------------------------------------
 *  Title    |  The search bar's answer offers to change its model
 *  Ref      |  SK1 (Background jobs: Search bar answers)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "How can I change the model used for Ctrl+K to something
 *           |  smarter?" An answer names its model; "Change model"
 *           |  beside the name opens the row that picks it.
 *  How      |  Render the answer view done, with and without a model
 *           |  and a handler, and press the link.
 * ------------------------------------------------------------------
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AnswerView } from '../src/keystone/AnswerView';
import { IDLE } from '../src/keystone/ask';

const noop = () => {};
const done = {
  ...IDLE,
  phase: 'done' as const,
  question: 'How do tides work?',
  text: 'The Moon pulls the oceans.',
  model: { id: 'anthropic/haiku', name: 'Haiku 5.5', tier: 'fast' as const, local: false },
};

describe('the answer names its model and offers to change it', () => {
  it('opens the row when Change model is pressed', () => {
    const onChangeModel = vi.fn();
    render(
      <AnswerView
        state={done}
        onBack={noop}
        onOpenThread={noop}
        onOpenCitation={noop}
        onChangeModel={onChangeModel}
      />,
    );
    expect(screen.getByText(/Haiku 5\.5/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change model' }));
    expect(onChangeModel).toHaveBeenCalledOnce();
  });

  it('shows no link while the answer is still being written, or when no model answered', () => {
    const { rerender } = render(
      <AnswerView
        state={{ ...done, phase: 'streaming' }}
        onBack={noop}
        onOpenThread={noop}
        onOpenCitation={noop}
        onChangeModel={noop}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Change model' })).toBeNull();
    rerender(
      <AnswerView
        state={{ ...done, model: null }}
        onBack={noop}
        onOpenThread={noop}
        onOpenCitation={noop}
        onChangeModel={noop}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Change model' })).toBeNull();
  });
});
