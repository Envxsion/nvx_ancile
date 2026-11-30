/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything: wording and states
 *  Ref      |  RL1b · spec RL1 section 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The counts read as plain sentences, the button says what
 *           |  happens, and the popover shows reasons, held automations
 *           |  and running nodes without ever stopping a node.
 * ------------------------------------------------------------------
 */
import type { StopAllPreview } from '@nvx/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StopBodyView, type StopBodyViewProps } from '../src/activity/StopBody';
import { countsInWords, stopLabel } from '../src/activity/stopAll';

const preview = (over: Partial<StopAllPreview> = {}): StopAllPreview => ({
  items: [{ kind: 'chat_turn', count: 3 }],
  automations_running: 0,
  automations_held: false,
  nodes: [],
  nodes_known: true,
  ...over,
});

const view = (over: Partial<StopBodyViewProps> = {}) => {
  const props: StopBodyViewProps = {
    preview: preview(),
    result: undefined,
    stopping: false,
    failed: false,
    onStop: vi.fn(),
    onResume: vi.fn(),
    onNodes: vi.fn(),
    onDone: vi.fn(),
    ...over,
  };
  return { props, ...render(<StopBodyView {...props} />) };
};

describe('Stop everything wording', () => {
  it('reads counts as a sentence', () => {
    expect(countsInWords([{ kind: 'chat_turn', count: 3 }])).toBe('3 answers');
    expect(
      countsInWords([
        { kind: 'chat_turn', count: 3 },
        { kind: 'import', count: 1 },
      ]),
    ).toBe('3 answers and 1 import');
    expect(
      countsInWords([
        { kind: 'agent', count: 1 },
        { kind: 'claude_code', count: 2 },
        { kind: 'import', count: 1 },
      ]),
    ).toBe('1 agent run, 2 Claude Code turns and 1 import');
    expect(countsInWords([])).toBe('');
  });

  it('the button says what happens', () => {
    expect(stopLabel({ items: [{ kind: 'chat_turn', count: 1 }] })).toBe('Stop 1 answer');
    expect(stopLabel({ items: [] })).toBe('Stop everything');
  });
});

describe('Stop everything popover', () => {
  it('asks first, holds automations, and presses stop', () => {
    const { props } = view();
    expect(screen.getByText('Stop 3 answers.')).toBeTruthy();
    expect(screen.getByText(/automations will be held until you press Resume/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop 3 answers' }));
    expect(props.onStop).toHaveBeenCalledOnce();
  });

  it('lists a running node and leaves it alone', () => {
    const { props } = view({ preview: preview({ nodes: [{ id: 'n1', name: 'GPU', state: 'running' }] }) });
    expect(screen.getByText(/1 node is/)).toBeTruthy();
    expect(screen.getByText(/leaves it alone/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Compute' }));
    expect(props.onNodes).toHaveBeenCalledOnce();
    expect(props.onStop).not.toHaveBeenCalled();
  });

  it('names what did not stop, in words', () => {
    view({
      result: {
        stopped: [{ kind: 'chat_turn', count: 2 }],
        failed: [
          {
            kind: 'agent',
            id: 'r1',
            reason: 'It has not answered Stop yet. Ancile asks it again for a few seconds.',
          },
        ],
        automations_held: true,
        nodes: [],
        took_ms: 120,
      },
    });
    expect(screen.getByText('Stopped 2 answers.')).toBeTruthy();
    expect(screen.getByText(/has not answered Stop yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resume automations' })).toBeTruthy();
  });

  it('offers Resume when automations are held and nothing runs, and disables Stop', () => {
    const { props } = view({ preview: preview({ items: [], automations_held: true }) });
    expect(screen.getByText('Nothing is running.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume automations' }));
    expect(props.onResume).toHaveBeenCalledOnce();
    expect((screen.getByRole('button', { name: 'Stop everything' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('says when Core cannot be asked', () => {
    view({ preview: undefined, failed: true });
    expect(screen.getByText(/could not check what is running/)).toBeTruthy();
  });
});
