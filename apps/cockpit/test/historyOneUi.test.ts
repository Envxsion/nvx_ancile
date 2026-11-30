/**
 * HI1 acceptance: "Every kind in the scope list renders through the one component. A test fails when a kind
 * ships its own history UI."
 *
 * The rule: a component whose job is to show an object's past lives in src/history/ (HistoryView, Shelf) and
 * is reached through lib/history.ts. A new file named like a history, a version list or a timeline anywhere
 * else fails here. The older per-kind surfaces below are the baseline: it may only shrink, and each one
 * says what moves it onto the one view.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { HISTORY_KINDS } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { KIND_HUE } from '../src/history/HistoryView';

const SRC = join(import.meta.dirname, '../src');

function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(tsx|ts)$/.test(p) && !/\.stories\./.test(p)) out.push(relative(SRC, p).replace(/\\/g, '/'));
  }
  return out;
}

/** Surfaces that still draw a past of their own. Shrink only. */
const BASELINE: Record<string, string> = {
  // TODO(phase-5): SR2's Versions panel (compare two versions, Use this version, the footer figure) moves onto
  // HistoryView once "Compare with…" between two versions exists.
  'sources/Versions.tsx': 'source versions: compare two, use one',
  'lib/versions.ts': 'the Versions panel data',
  // TODO(phase-5): ST1's Changes sheet is the settings kind drawn with its own filters and grouping.
  'routes/settings/ChangesSheet.tsx': 'settings changes, with filters and grouping',
  'routes/settings/useChanges.ts': 'the Changes sheet data',
  // The branch tree is the lane drawing HI1 shares with RP1's tree; it stays until that drawing is common.
  'tree/BranchTree.tsx': 'the branch tree (lanes)',
  // TODO(phase-5): RP1 file history in a repository plugs into HistoryView as kind repo_file.
  'repos/RepoPanel.tsx': 'repository commit history',
  // NB3 merge history is not a version spine.
  'notebooks/MergeHistory.tsx': 'notebook merge record',
  // TODO(phase-5): NK2a's note timeline (who changed it, read it as it was, restore, take back one change)
  // moves onto HistoryView as kind `note` once Core's note history adapter exists (HISTORY_KIND_INFO.note).
  'notes/Timeline.tsx': 'a note’s timeline: restore and take back one change, per actor',
  'receipt/Timeline.tsx': 'a run receipt timeline, not an object history',
  'thread/LabChanges.tsx': 'the files a run changed, not a history',
  // Surface kinds a model draws in an answer (a timeline of events, the files a change set touched): cards of
  // the answer's own data, not the history of an object in the workspace.
  'surfaces/kinds/Timeline.tsx': 'the timeline card a model draws, not an object history',
  'surfaces/kinds/Changes.tsx': 'the changes card a model proposes, not an object history',
};

const LOOKS_LIKE_HISTORY = /(histor|versions|timeline|changes)/i;

describe('HI1: one history UI', () => {
  const all = files(SRC);

  it('no new file draws a history, a version list or a timeline outside src/history', () => {
    const found = all.filter(
      (f) =>
        !f.startsWith('history/') &&
        /\.tsx$|use[A-Z]\w*\.ts$|\/versions\.ts$/.test(f) &&
        LOOKS_LIKE_HISTORY.test(f.split('/').at(-1) ?? '') &&
        // lib/history.ts and the settings panel that hosts the storage control are the one view's own.
        f !== 'lib/history.ts' &&
        f !== 'routes/settings/HistoryStorage.tsx' &&
        f !== 'memory/History.tsx' &&
        f !== 'shell/RecentlyDeleted.tsx',
    );
    const unknown = found.filter((f) => !(f in BASELINE));
    expect(
      unknown,
      'A history surface must be the one HistoryView (src/history). If this is an older surface, add it to BASELINE with a TODO.',
    ).toEqual([]);
  });

  it('every baseline entry still exists (the list only shrinks)', () => {
    const gone = Object.keys(BASELINE).filter((f) => !all.includes(f));
    expect(gone, 'These moved onto the one view or were deleted: remove them from BASELINE.').toEqual([]);
  });

  it('memory history and Recently deleted are the one view, not copies of it', () => {
    expect(readFileSync(join(SRC, 'memory/History.tsx'), 'utf8')).toMatch(/<HistoryView kind="memory"/);
    expect(readFileSync(join(SRC, 'shell/RecentlyDeleted.tsx'), 'utf8')).toMatch(/history\/Shelf/);
    expect(readFileSync(join(SRC, 'history/HistoryView.tsx'), 'utf8')).toMatch(
      /kind === 'deleted'\) return <Shelf/,
    );
  });

  it('every kind in the scope list has a hue, so it can be drawn by the one component', () => {
    for (const k of HISTORY_KINDS) expect(KIND_HUE[k], k).toBeTruthy();
  });

  it('nothing outside src/history draws the spine', () => {
    const drawers = all.filter(
      (f) =>
        !f.startsWith('history/') &&
        /\.tsx$/.test(f) &&
        readFileSync(join(SRC, f), 'utf8').includes('history__spine'),
    );
    expect(drawers).toEqual([]);
  });
});
