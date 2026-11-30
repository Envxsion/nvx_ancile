/**
 * ------------------------------------------------------------------
 *  Title    |  Undo: the choice dialog, the plan rules and the words
 *  Ref      |  spec LB5 (UI) · undo/UndoDialog.tsx · lib/undo.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A file changed since is listed and kept by default, the
 *           |  person can take the undo for one file, the project's git
 *           |  is offered and can be left, and a plan asks only when it
 *           |  must. The toast after an undo says what happened.
 *  How      |  UndoDialog on its own with a plan Core would send; the
 *           |  pure rules (needsChoice, doneWords) directly.
 * ------------------------------------------------------------------
 */

import type { UndoOutcome } from '@nvx/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { conflictsOf, doneWords, needsChoice } from '../src/lib/undo';
import { UndoDialog } from '../src/undo/UndoDialog';

const plan = (over: Partial<UndoOutcome> = {}): UndoOutcome => ({
  run_id: 'run_1',
  state: 'preview',
  undone: false,
  undo_id: null,
  files: [
    { path: 'src/login.ts', action: 'keep', folder_id: 'f1', conflict: { cause: 'outside' } },
    { path: 'docs/notes.md', action: 'keep', folder_id: 'f1', conflict: { cause: 'run', by: 'run_2' } },
    { path: 'src/session.ts', action: 'put_back', folder_id: 'f1' },
  ],
  counts: { put_back: 1, removed: 0, kept: 2, failed: 0, already: 0 },
  failed: [],
  too_large: [],
  refs: null,
  redo: false,
  ...over,
});

describe('which plans ask first', () => {
  it('only the ones with a file changed since or the project’s git to move', () => {
    expect(needsChoice(plan())).toBe(true);
    expect(needsChoice(plan({ files: [{ path: 'a', action: 'put_back', folder_id: 'f1' }] }))).toBe(false);
    expect(
      needsChoice(
        plan({
          files: [],
          refs: {
            changes: [{ kind: 'moved', name: 'main', from: 'b', to: 'a', commits: 1 }],
            not_undone: [],
            blocked: null,
            applied: false,
          },
        }),
      ),
    ).toBe(true);
    expect(conflictsOf(plan()).map((f) => f.path)).toEqual(['src/login.ts', 'docs/notes.md']);
  });
});

describe('the words after an undo', () => {
  it('count the files, name what was kept and what could not be undone, and say Redo brings them back', () => {
    const w = doneWords(
      plan({
        state: 'done',
        counts: { put_back: 2, removed: 1, kept: 1, failed: 0, already: 0 },
        refs: {
          changes: [],
          not_undone: ['1 commit already pushed from main'],
          blocked: null,
          applied: false,
        },
      }),
      { kind: 'run', runId: 'run_1', threadId: 'thr_1' },
    );
    expect(w.title).toBe('Run undone: 3 files put back');
    expect(w.body).toContain('1 file kept as you changed it.');
    expect(w.body).toContain('Not undone: 1 commit already pushed from main.');
    expect(
      doneWords(plan({ counts: { put_back: 1, removed: 0, kept: 0, failed: 0, already: 0 } }), {
        kind: 'redo',
        undoId: 'u',
        threadId: 't',
      }).title,
    ).toBe('Redone: 1 file put back as before');
  });
});

describe('the choice dialog', () => {
  it('lists the files changed since, keeps them by default, and sends what the person chose', () => {
    const onConfirm = vi.fn();
    render(<UndoDialog plan={plan()} what="this run" onClose={() => undefined} onConfirm={onConfirm} />);
    expect(screen.getByText('Some files changed since')).toBeTruthy();
    expect(screen.getByText('src/login.ts')).toBeTruthy();
    expect(screen.getByText('You changed it after the run')).toBeTruthy();
    expect(screen.getByText('Another run changed it')).toBeTruthy();
    // Everything is "Keep mine" until the person says otherwise.
    const keeps = screen.getAllByRole('radio', { name: 'Keep mine' });
    expect(keeps.every((r) => r.getAttribute('aria-checked') === 'true')).toBe(true);
    fireEvent.click(screen.getAllByRole('radio', { name: 'Take the undo' })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Undo this run' }));
    expect(onConfirm).toHaveBeenCalledWith({ 'src/login.ts': 'take' }, false);
  });

  it('leaves everything as it is when closed, and offers the project’s git with the pushed commit named', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <UndoDialog
        plan={plan({
          files: [{ path: 'a.txt', action: 'put_back', folder_id: 'f1' }],
          refs: {
            changes: [
              {
                kind: 'moved',
                name: 'main',
                from: 'b2c3d4e5f6a1',
                to: 'a1b2c3d4e5f6',
                commits: 2,
                pushed: 0,
              },
            ],
            not_undone: ['1 commit already pushed from release'],
            blocked: null,
            applied: false,
          },
        })}
        what="this run"
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );
    expect(screen.getByText(/main goes back 2 commits to a1b2c3d/)).toBeTruthy();
    expect(screen.getByText(/Not undone: 1 commit already pushed from release/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Leave everything as it is' }));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    // Confirming with the box left on puts the git back too.
    fireEvent.click(screen.getByRole('button', { name: 'Undo this run' }));
    expect(onConfirm).toHaveBeenCalledWith({}, true);
  });
});
