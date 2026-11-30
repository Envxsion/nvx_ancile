/**
 * ------------------------------------------------------------------
 *  Title    |  A run in its own folder: the card's RP2c states
 *  Ref      |  apps/cockpit/src/worktrees/WorktreeCard.tsx · RP2c
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Merge asks which branch when the folder moved, and
 *           |  waits (saying why) while a merge is half done; a
 *           |  resumed Claude Code session that shares its folder is
 *           |  offered a copy; a list proposed for the project is
 *           |  used, edited or put off, never written by itself; a
 *           |  folder that is still held says it will finish later.
 *  How      |  The card on its own, as WorktreeCardView draws it.
 * ------------------------------------------------------------------
 */

import { WORKTREE_NOT_SANDBOX, type WorktreeCard } from '@nvx/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProposalBlock, SharedOfferView, WorktreeCardView } from '../src/worktrees/WorktreeCard';

afterEach(cleanup);

const card = (over: Partial<WorktreeCard> = {}): WorktreeCard => ({
  id: 'wt_x00001',
  run_id: 'run_x',
  engine: 'claude-code',
  model: null,
  mode: 'worktree',
  status: 'finished',
  branch: 'ancile/abc-fix',
  base_branch: 'main',
  base_sha: 'abc',
  path: '/data/wt',
  rel: '',
  project_dir: '/work',
  created_at: '2026-11-23T01:00:00.000Z',
  ended_at: '2026-11-23T01:20:00.000Z',
  setup: { state: 'none', command: null, exit_code: null, output_tail: null, reason: null },
  notes: [],
  changes: {
    files: 1,
    additions: 1,
    deletions: 0,
    commits: 1,
    uncommitted: false,
    unmerged: true,
    overlap: [],
  },
  layout: { kind: 'split', on: null, why: 'It has its own folder.' },
  resources: [],
  overlaps: [],
  queue: null,
  offers: ['review', 'merge', 'keep', 'discard'],
  not_sandbox: WORKTREE_NOT_SANDBOX,
  ...over,
});

describe('where Merge goes', () => {
  it('asks which branch when the folder moved, in the words of the brief, and sends the one that is pressed', () => {
    const act = vi.fn();
    render(
      <WorktreeCardView
        card={card({ merge_target: { started_on: 'main', now_on: 'feature-x' } })}
        onAct={act}
      />,
    );
    expect(screen.queryByRole('button', { name: /^Merge into main$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Merge into main, where it started' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'merge', into: 'main' });
    fireEvent.click(screen.getByRole('button', { name: 'Merge into feature-x, where you are now' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'merge', into: 'feature-x' });
  });

  it('the merge queue asks the same, and sends the one that is pressed (AB1)', () => {
    const act = vi.fn();
    render(
      <WorktreeCardView
        card={card({
          offers: ['review', 'merge', 'queue'],
          merge_target: { started_on: 'main', now_on: 'feature-x' },
        })}
        onAct={act}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Add to the merge queue' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add to the queue for main, where it started' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'queue', into: 'main' });
    fireEvent.click(
      screen.getByRole('button', { name: 'Add to the queue for feature-x, where you are now' }),
    );
    expect(act).toHaveBeenLastCalledWith({ op: 'queue', into: 'feature-x' });
  });

  it('the queue with the folder where it started is the one button it always had', () => {
    const act = vi.fn();
    render(<WorktreeCardView card={card({ offers: ['review', 'merge', 'queue'] })} onAct={act} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to the merge queue' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'queue' });
  });

  it('a folder that is not on a branch offers only where it started', () => {
    render(
      <WorktreeCardView
        card={card({ merge_target: { started_on: 'main', now_on: null } })}
        onAct={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Merge into main, where it started' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /where you are now/ })).toBeNull();
  });

  it('with the folder where it started there is the one button it always had', () => {
    render(<WorktreeCardView card={card()} onAct={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Merge into main' })).toBeTruthy();
  });

  it('a merge half done in the folder says why, and Merge waits', () => {
    const act = vi.fn();
    render(
      <WorktreeCardView
        card={card({
          merge_blocked: 'A merge is half done in your folder. Finish or abort it, then merge again.',
        })}
        onAct={act}
      />,
    );
    expect(screen.getByText(/A merge is half done in your folder/)).toBeTruthy();
    const merge = screen.getByRole('button', { name: 'Merge into main' }) as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    fireEvent.click(merge);
    expect(act).not.toHaveBeenCalled();
  });
});

describe('a copy, a held folder', () => {
  it('a copy a session was continued in says where it came from', () => {
    render(
      <WorktreeCardView
        card={card({
          status: 'running',
          offers: [],
          changes: null,
          seam: 'Continued in a copy · from a handoff written at 2:10 pm',
        })}
        onAct={vi.fn()}
      />,
    );
    expect(screen.getByText(/Continued in a copy · from a handoff written at 2:10 pm/)).toBeTruthy();
  });

  it('a folder still held says it will finish later', () => {
    render(
      <WorktreeCardView
        card={card({
          status: 'kept',
          finishing_later: 'Some files are still in use, so it will finish on the next daily pass.',
        })}
        onAct={vi.fn()}
      />,
    );
    expect(screen.getByText(/next daily pass/)).toBeTruthy();
  });

  it('a session that shares its folder is offered a copy, and the button sends the run', () => {
    const go = vi.fn();
    render(
      <SharedOfferView
        offer={{
          run_id: 'run_x',
          thread_id: 'thr_x',
          other_run_id: 'run_o',
          engine: 'claude-code',
          folder: '/work',
          message: 'Another run is writing in this folder. Continue in a copy.',
        }}
        onContinue={go}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue in a copy' }));
    expect(go).toHaveBeenCalledWith('run_x');
  });
});

describe('a list proposed for the project', () => {
  const proposal = {
    config: {
      copy: [],
      link: [],
      checks: [],
      resources: { ports: [], names: [], folders: [], exclusive: [] },
    },
    text: '{\n  "resources": {}\n}\n',
    reasons: ['.env.example sets PORT to 3000, so each run gets its own port after it.'],
  };

  it('says where it comes from; Use it and Not now each send their own answer, and nothing is sent before', () => {
    const act = vi.fn();
    render(<ProposalBlock proposal={proposal} onAct={act} />);
    expect(screen.getByText(/\.env\.example sets PORT to 3000/)).toBeTruthy();
    expect(act).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use it' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'list', choice: 'use' });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'list', choice: 'later' });
  });

  it('Edit opens the list; what is saved is what was edited, and text that is not JSON is said, not sent', () => {
    const act = vi.fn();
    render(<ProposalBlock proposal={proposal} onAct={act} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByLabelText('.ancile/worktree.json') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '{ nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this list' }));
    expect(screen.getByText('That is not valid JSON yet.')).toBeTruthy();
    expect(act).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '{"setup":"pnpm install"}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this list' }));
    expect(act).toHaveBeenLastCalledWith({ op: 'list', choice: 'use', config: { setup: 'pnpm install' } });
  });

  it('a card with a proposal shows the block, and one without does not', () => {
    const { rerender } = render(<WorktreeCardView card={card({ proposal })} onAct={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'A list for this project' })).toBeTruthy();
    rerender(<WorktreeCardView card={card()} onAct={vi.fn()} />);
    expect(screen.queryByRole('group', { name: 'A list for this project' })).toBeNull();
  });
});
