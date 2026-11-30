/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Undo (what it covers, the choice, Redo)
 *  Ref      |  spec LB5 (UI) · LI1 (docs/testing.md,
 *           |  States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The states of Undo as a person meets them: the run's
 *           |  line when it covered everything, when it covered part
 *           |  (a push, an install, a protected file), when the run
 *           |  changed nothing, after an undo with Redo, with git
 *           |  missing and with the disk nearly full; a step's Undo
 *           |  control; and the choice dialog for files changed since
 *           |  and for the project's own git.
 *  How      |  The run's line reads GET /runs/:id/undo, which the
 *           |  stories seed. The dialog takes the plan Core made.
 *           |  The dialogs are portalled, so they are drawn in the
 *           |  window, not a tile.
 * ------------------------------------------------------------------
 */

import type { RunUndo as RunUndoData, UndoOutcome } from '@nvx/contracts';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import undoContract from '../contracts/undo.contract';
import { runUndoKey } from '../lib/undo';
import { RunUndo } from './RunUndo';
import { UndoDialog } from './UndoDialog';

const RUN = 'run_gallery';
const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const cover = (over: Partial<RunUndoData>): RunUndoData => ({
  run_id: RUN,
  enabled: true,
  off: null,
  line: '3 files put back.',
  not_undone: [],
  files: { put_back: 3, removed: 0 },
  folders: [
    {
      id: 'f1',
      path: 'C:/work/project',
      steps: [
        { call: 'c1', tool: 'fs_write', files: 2 },
        { call: 'c2', tool: 'terminal_run', files: 1 },
      ],
    },
  ],
  undone: null,
  ...over,
});

function line(c: StoryCtx, data: RunUndoData) {
  quietCore(c);
  c.query(runUndoKey(RUN), data);
  return (
    <div className="thread" style={{ padding: 8 }}>
      <RunUndo runId={RUN} threadId="thr_gallery" />
    </div>
  );
}

const plan = (c: StoryCtx, over: Partial<UndoOutcome> = {}): UndoOutcome => ({
  run_id: RUN,
  state: 'preview',
  undone: false,
  undo_id: null,
  files: [
    {
      path: c.hard ? c.str.path.replaceAll('\\', '/') : 'src/login.ts',
      action: 'keep',
      folder_id: 'f1',
      conflict: { cause: 'outside' },
    },
    { path: 'docs/notes.md', action: 'keep', folder_id: 'f1', conflict: { cause: 'run', by: 'run_2' } },
    { path: 'src/session.ts', action: 'put_back', folder_id: 'f1' },
    { path: 'src/old-helpers.ts', action: 'remove', folder_id: 'f1' },
  ],
  counts: { put_back: 1, removed: 1, kept: 2, failed: 0, already: 0 },
  failed: [],
  too_large: [],
  refs: null,
  redo: false,
  ...over,
});

export default defineStories({
  id: 'undo.run-line',
  title: 'Undo: what it covers, the choice, Redo',
  minTile: [260, 120],
  maturity: 'draft',
  contract: undoContract,
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('The line is drawn once Core has answered; until then nothing shows.'),
    // A run that used tools and changed no file: one plain line.
    empty: (c) =>
      line(
        c,
        cover({
          line: 'No files on this computer were changed.',
          files: { put_back: 0, removed: 0 },
          folders: [
            { id: 'f1', path: 'C:/work/project', steps: [{ call: 'c1', tool: 'terminal_run', files: 0 }] },
          ],
        }),
      ),
    error: na('A failed undo is reported as a notice, not drawn in the line.'),
    // Part of what the run did can be put back: the rest is named.
    partial: (c) =>
      line(
        c,
        cover({
          line: '3 files put back. Not undone: 1 push, npm install (node_modules), 1 message sent.',
          not_undone: ['1 push', 'npm install (node_modules)', '1 message sent'],
        }),
      ),
    cancelled: na('Stopping a run does not change a line that is already drawn.'),
    offline: na('The line works from what Core last said; an undo reports its own error.'),
    private: na('A private notebook changes what is sent, not how the line looks.'),
    noKey: na('Undo needs no model or key.'),
    overBudget: na('The line does not show spend.'),
    modelUnavailable: na('Undo needs no model.'),

    covered: (c) => line(c, cover({})),
    // Every kind of cover note at once: protected, large, a process.
    notStored: (c) =>
      line(
        c,
        cover({
          line: '2 files put back. Not undone: 1 process started, 1 protected file (never stored), 1 file over 25 MB (not stored).',
          files: { put_back: 2, removed: 0 },
        }),
      ),
    undone: (c) =>
      line(
        c,
        cover({
          line: '3 files put back.',
          undone: { undo_id: 'und_1', at: 1, redone: false },
        }),
      ),
    noGit: (c) =>
      line(
        c,
        cover({
          enabled: false,
          off: 'git',
          line: 'Undo is off: git is not installed.',
          files: { put_back: 0, removed: 0 },
        }),
      ),
    diskFull: (c) =>
      line(
        c,
        cover({
          off: 'disk',
          line: 'Undo is paused: the disk is nearly full. Not undone: 1 push.',
          not_undone: ['1 push'],
        }),
      ),
    // The choice before a file the person changed is overwritten.
    changedSince: {
      render: (c) => <UndoDialog plan={plan(c)} what="this run" onClose={noop} onConfirm={noop} />,
      stage,
    },
    changedSinceMany: {
      render: (c) => (
        <UndoDialog
          plan={plan(c, {
            files: Array.from({ length: 12 }, (_, i) => ({
              path: i === 0 && c.hard ? c.str.path.replaceAll('\\', '/') : `src/module-${i}/file-${i}.ts`,
              action: 'keep' as const,
              folder_id: 'f1',
              conflict: { cause: (['outside', 'run', 'later'] as const)[i % 3] as 'outside' },
            })),
          })}
          what="everything since this message"
          onClose={noop}
          onConfirm={noop}
        />
      ),
      stage,
    },
    gitMoves: {
      render: (c) => (
        <UndoDialog
          plan={plan(c, {
            files: [{ path: 'src/session.ts', action: 'put_back', folder_id: 'f1' }],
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
                { kind: 'created', name: 'feature-login', from: 'b2c3d4e5f6a1', to: null },
              ],
              not_undone: ['1 commit already pushed from release'],
              blocked: null,
              applied: false,
            },
          })}
          what="this run"
          onClose={noop}
          onConfirm={noop}
        />
      ),
      stage,
    },
  },
});
