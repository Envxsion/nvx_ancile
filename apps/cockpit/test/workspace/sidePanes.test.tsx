/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the side space's panes as drawn
 *  Ref      |  UX1a §3 (they follow as you scroll) · §9 (states)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The sources, steps and Why panes say something plain
 *           |  when there is no answer yet, follow the answer in
 *           |  view when there is one, and let the signal layer put
 *           |  its own content into Why.
 * ------------------------------------------------------------------
 */

import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useAnswerInView } from '../../src/thread/answerInView';
import { CitedPane, StepsPane, WhyPane } from '../../src/workspace/SidePanes';
import { registerWhy, useWhyContent } from '../../src/workspace/whySlot';

const answer = (id: string, parts: unknown[], extra: object = {}) =>
  ({ id, role: 'assistant', modelId: 'echo', parts, blocks: [], ...extra }) as never;

afterEach(() => {
  useAnswerInView.setState({ threadId: null, message: null, watchers: 0 });
  useWhyContent.setState({ Content: null });
});

describe('the side panes', () => {
  it('say what to do when no answer is in view, and watch only while open', () => {
    const { unmount } = render(<CitedPane />);
    expect(screen.getByText('Scroll to an answer and its sources show here.')).toBeTruthy();
    expect(useAnswerInView.getState().watchers).toBe(1);
    unmount();
    expect(useAnswerInView.getState().watchers).toBe(0);
  });

  it('list the citations of the answer in view, and follow it when it changes', () => {
    render(<CitedPane />);
    const cite = (marker: number, title: string) => ({
      type: 'citation_ref',
      marker,
      chunk_id: 'c',
      source_id: `s${marker}`,
      char_start: 0,
      char_end: 3,
      quote: `quote ${marker}`,
      source_title: title,
    });
    act(() => useAnswerInView.setState({ message: answer('a1', [cite(1, 'First source')]) }));
    expect(screen.getByText('First source')).toBeTruthy();
    act(() => useAnswerInView.setState({ message: answer('a2', [cite(1, 'Second source')]) }));
    expect(screen.queryByText('First source')).toBeNull();
    expect(screen.getByText('Second source')).toBeTruthy();
    act(() => useAnswerInView.setState({ message: answer('a3', []) }));
    expect(screen.getByText('This answer cites no sources.')).toBeTruthy();
  });

  it('list the steps of a run, and say when there are none', () => {
    render(<StepsPane />);
    act(() =>
      useAnswerInView.setState({
        message: answer('a1', [
          { type: 'tool_call', call_id: 't', tool: 'read_file', args: { path: 'a.ts' } },
        ]),
      }),
    );
    expect(screen.getByText('Running')).toBeTruthy();
    act(() => useAnswerInView.setState({ message: answer('a2', []) }));
    expect(screen.getByText('This answer used no tools.')).toBeTruthy();
  });

  it('show the model that answered until the signal layer registers its own Why', () => {
    render(<WhyPane threadId="t1" />);
    act(() => useAnswerInView.setState({ message: answer('a1', [], { modelId: 'echo' }) }));
    expect(screen.getByText(/^Answered by /)).toBeTruthy();
    act(() => registerWhy(({ threadId }) => <p>Reasons for {threadId}</p>));
    expect(screen.getByText('Reasons for t1')).toBeTruthy();
  });
});
