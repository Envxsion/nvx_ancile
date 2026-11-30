/**
 * DR1, what the person sees: the recovered row (when it shows, what it lists, what its buttons ask), the note
 * under an interrupted answer and Continue from here (a new turn, never the old question again), the choice
 * between two copies of a draft, and the backup test sentence. Times are 12-hour.
 */
import type { Recovery, RestoreTestStatus } from '@nvx/contracts/recovery';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/turns', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/turns')>();
  return { ...real, sendMessage: vi.fn().mockResolvedValue(undefined) };
});

import { both, decideDraft, dropCopy, keepCopy, readCopy } from '../src/lib/draftSync';
import { recoveryNotice, testedLine, whenLabel } from '../src/lib/recovery';
import { sendMessage } from '../src/lib/turns';
import { RecoveredView, summaryOf } from '../src/recovered/RecoveredStrip';
import { DraftConflict } from '../src/thread/DraftConflict';
import { CONTINUE_TEXT, InterruptedNote } from '../src/thread/InterruptedNote';

const NOW = new Date(2026, 10, 13, 16, 30, 0);
const at = (h: number, m: number, day = 13) => new Date(2026, 10, day, h, m, 0).toISOString();

const recovery = (over: Partial<Recovery> = {}): Recovery => ({
  unclean: true,
  noticed_at: at(16, 20),
  dismissed: false,
  answers: [],
  drafts: [],
  runs: [],
  safe_mode: { active: false, offered: false },
  disk_full: false,
  ...over,
});
const answer = (i = 1) => ({
  message_id: `msg_${i}`,
  thread_id: `thr_${i}`,
  thread_title: `Tax questions ${i}`,
  at: at(16, 12),
  chars: 300,
  preview: 'The deduction applies when',
});

beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

describe('times are 12-hour', () => {
  it('says 4:12 pm today, a weekday within the week, and the date after that', () => {
    expect(whenLabel(at(16, 12), NOW)).toBe('4:12 pm');
    expect(whenLabel(at(9, 5), NOW)).toBe('9:05 am');
    expect(whenLabel(at(16, 10, 10), NOW)).toBe('Tue 4:10 pm');
    expect(whenLabel(at(16, 10, 1), NOW)).toBe('1 Nov, 4:10 pm');
  });
});

describe('when the recovered row shows', () => {
  it('not from a clean stop, not when nothing was kept, not after Dismiss, not in safe mode', () => {
    expect(recoveryNotice(undefined, false).show).toBe(false);
    expect(recoveryNotice(recovery({ unclean: false, answers: [answer()] }), false).show).toBe(false);
    expect(recoveryNotice(recovery(), false).show).toBe(false);
    expect(recoveryNotice(recovery({ answers: [answer()], dismissed: true }), false).show).toBe(false);
    expect(recoveryNotice(recovery({ answers: [answer()] }), true).show).toBe(false);
  });

  it('after an unclean stop with something kept; when safe mode is offered; on a full disk', () => {
    expect(recoveryNotice(recovery({ answers: [answer()] }), false)).toMatchObject({ show: true, items: 1 });
    expect(recoveryNotice(recovery({ safe_mode: { active: false, offered: true } }), false).safeOffered).toBe(
      true,
    );
    expect(recoveryNotice(recovery({ unclean: false, disk_full: true }), false).show).toBe(true);
  });
});

describe('the recovered row', () => {
  it('says what was kept in one sentence, with the lists behind Review', () => {
    expect(
      summaryOf({
        answers: [answer(1), answer(2)],
        drafts: [{ thread_id: 't', parent_id: '', thread_title: '', at: at(16, 0), preview: 'x' }],
        runs: [{ run_id: 'r', thread_id: null, thread_title: '', at: at(16, 0), effects_total: 0 }],
      }),
    ).toBe('Kept: 2 answers, 1 draft and 1 run.');
    render(<RecoveredView recovery={recovery({ answers: [answer()] })} now={NOW} />);
    expect(screen.getByText(/stopped unexpectedly/)).toBeInTheDocument();
    expect(screen.queryByText(/Interrupted at/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(screen.getByText('Interrupted at 4:12 pm')).toBeInTheDocument();
    expect(screen.getByText(/Tax questions 1/)).toBeInTheDocument();
  });

  it('caps a long list and says how many more', () => {
    render(
      <RecoveredView
        open
        now={NOW}
        recovery={recovery({ answers: Array.from({ length: 12 }, (_, i) => answer(i + 1)) })}
      />,
    );
    expect(screen.getAllByText(/Interrupted at/)).toHaveLength(5);
    expect(screen.getByText('and 7 more')).toBeInTheDocument();
  });

  it('Open, Resume, Dismiss and the safe mode buttons ask for what they say', () => {
    const onOpen = vi.fn();
    const onResume = vi.fn();
    const onStop = vi.fn();
    const onDismiss = vi.fn();
    const onSafe = vi.fn();
    const onNormal = vi.fn();
    render(
      <RecoveredView
        open
        now={NOW}
        recovery={recovery({
          answers: [answer()],
          runs: [
            { run_id: 'run_1', thread_id: 'thr_r', thread_title: 'Release', at: at(16, 1), effects_total: 2 },
          ],
          safe_mode: { active: false, offered: true },
        })}
        onOpenThread={onOpen}
        onResume={onResume}
        onStopRun={onStop}
        onDismiss={onDismiss}
        onSafeMode={onSafe}
        onStartNormally={onNormal}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledWith('thr_1');
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(onResume).toHaveBeenCalledWith('run_1', 'thr_r');
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[1] as HTMLElement);
    expect(onStop).toHaveBeenCalledWith('run_1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0] as HTMLElement);
    expect(onDismiss).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start in safe mode' }));
    expect(onSafe).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start normally' }));
    expect(onNormal).toHaveBeenCalled();
    expect(screen.getByText(/stopped unexpectedly twice in ten minutes/)).toBeInTheDocument();
    expect(screen.getByText(/without engines, automations, extensions or custom CSS/)).toBeInTheDocument();
  });

  it('draws nothing when there is nothing to say, and says a full disk plainly', () => {
    const { container, rerender } = render(
      <RecoveredView recovery={recovery({ unclean: false })} now={NOW} />,
    );
    expect(container.querySelector('.recovered')).toBeNull();
    rerender(<RecoveredView recovery={recovery({ unclean: false, disk_full: true })} now={NOW} />);
    expect(screen.getByText(/The disk is full, so NVX Ancile cannot save/)).toBeInTheDocument();
  });
});

describe('under an interrupted answer', () => {
  it('says when, and Continue from here is a new turn on the partial answer, not a resend', async () => {
    render(<InterruptedNote at={at(16, 12)} threadId="thr_1" messageId="msg_9" modelId="fake/a" now={NOW} />);
    expect(screen.getByText(/Interrupted at 4:12 pm/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue from here' }));
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith({
      threadId: 'thr_1',
      parentId: 'msg_9', // the partial answer is the parent, so it is the context
      text: CONTINUE_TEXT,
      model: 'fake/a',
    });
    // the earlier question is not in what is sent
    expect(JSON.stringify(vi.mocked(sendMessage).mock.calls)).not.toMatch(/Tax questions/);
  });
});

describe('two copies of a draft', () => {
  it('the same text, or one that only adds to the other, is decided without asking', () => {
    expect(decideDraft('hello', 'hello')).toBe('local');
    expect(decideDraft('hello world', 'hello')).toBe('local');
    expect(decideDraft('hello', 'hello world')).toBe('server');
    expect(decideDraft('', 'from core')).toBe('server');
    expect(decideDraft('only here', '')).toBe('local');
  });

  it('two different texts are put to you, and the one not chosen is kept as a copy', () => {
    expect(decideDraft('Compare the two plans', 'Draft a reply to Sam')).toBe('ask');
    keepCopy('nvx.ancile.draft:t:root', 'Draft a reply to Sam');
    expect(readCopy('nvx.ancile.draft:t:root')).toBe('Draft a reply to Sam');
    // copies never use the prefix the sidebar counts drafts by
    expect(localStorage.key(0)?.startsWith('nvx.ancile.draft:')).toBe(false);
    dropCopy('nvx.ancile.draft:t:root');
    expect(readCopy('nvx.ancile.draft:t:root')).toBe('');
    expect(both('one \n', '\n two')).toBe('one\n\ntwo');
  });

  it('the row offers Keep this device’s, Keep the other and Keep both; for two windows, Restore my text', () => {
    const mine = vi.fn();
    const other = vi.fn();
    const bothFn = vi.fn();
    const { unmount } = render(
      <DraftConflict kind="diverged" onKeepMine={mine} onKeepOther={other} onKeepBoth={bothFn} />,
    );
    fireEvent.click(screen.getByRole('button', { name: "Keep this device's" }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep the other' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }));
    expect([mine, other, bothFn].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
    unmount();
    const restore = vi.fn();
    render(<DraftConflict kind="window" onKeepMine={restore} onDismiss={() => undefined} />);
    expect(screen.getByText(/Another window changed this draft/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore my text' }));
    expect(restore).toHaveBeenCalled();
  });
});

describe('the backup test sentence', () => {
  const status = (over: Partial<RestoreTestStatus>): RestoreTestStatus => ({
    last: null,
    running: false,
    paused: null,
    newest_backup: { name: 'b.dump', created_at: at(6, 0, 7) },
    next_due: null,
    ...over,
  });
  const last = (state: 'passed' | 'failed') => ({
    at: at(16, 10, 10),
    backup: 'b.dump',
    state,
    took_ms: 1000,
    checks: [],
    failure:
      state === 'failed' ? { title: 'It did not restore', hint: 'Back up now, then test again.' } : null,
  });

  it('says passed with the day and the time', () => {
    expect(testedLine(status({ last: last('passed') }), NOW)).toBe(
      'Last tested restore: Tue 4:10 pm, passed.',
    );
  });
  it('says a failure with what to do', () => {
    expect(testedLine(status({ last: last('failed') }), NOW)).toBe(
      'Last tested restore: Tue 4:10 pm, failed. Back up now, then test again.',
    );
  });
  it('says never tested, running, paused and no backup yet', () => {
    expect(testedLine(status({}), NOW)).toMatch(/has not been test-restored yet/);
    expect(testedLine(status({ running: true }), NOW)).toBe('Testing the latest backup now.');
    expect(testedLine(status({ paused: 'Memory is low, so the test is waiting.' }), NOW)).toBe(
      'Memory is low, so the test is waiting. It runs when there is room.',
    );
    expect(testedLine(status({ newest_backup: null }), NOW)).toMatch(/no backup to test yet/);
  });
});
