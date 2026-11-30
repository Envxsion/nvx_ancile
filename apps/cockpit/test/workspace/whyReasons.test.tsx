/**
 * ------------------------------------------------------------------
 *  Title    |  The Why pane's reasons (IL1a in UX1a's slot)
 *  Ref      |  IL1a · UX1a
 *  ID       |  cockpit-test
 * ------------------------------------------------------------------
 *  Purpose  |  Loading the receipt's reasons registers them in the
 *           |  side space's Why pane, and the pane shows the signal
 *           |  layer's evidence line for the answer in view.
 * ------------------------------------------------------------------
 */

import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/factcheck', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/factcheck')>();
  return {
    ...real,
    useExplain: (id: string | null) => ({
      data: id
        ? {
            evidence: {
              line: 'Chosen because it passed 92% of checks on code questions here (41 answers).',
              basis: 'evidence',
            },
          }
        : undefined,
      isPending: false,
    }),
  };
});

import '../../src/receipt/whyReasons';
import { useAnswerInView } from '../../src/thread/answerInView';
import { WhyPane } from '../../src/workspace/SidePanes';

describe('the Why pane with the signal layer', () => {
  it('shows the model that answered and what NVX Ancile has learned about it', () => {
    render(<WhyPane threadId="t1" />);
    act(() =>
      useAnswerInView.setState({
        message: { id: 'a1', role: 'assistant', modelId: 'echo', parts: [], blocks: [] } as never,
      }),
    );
    expect(screen.getByText(/^Answered by /)).toBeTruthy();
    expect(screen.getByText(/passed 92% of checks on code questions/)).toBeTruthy();
    useAnswerInView.setState({ threadId: null, message: null, watchers: 0 });
  });
});
