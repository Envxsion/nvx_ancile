/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the changes surface
 *  Ref      |  roadmap DI1, GU1 (DI3e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of what a run changed: still writing (no
 *           |  buttons yet), ready in its own folder (Merge, Keep,
 *           |  Discard), with files also changed in the project, with
 *           |  a branch to choose, with Merge waiting on a half-done
 *           |  merge; ready in place (Undo); merged, kept, discarded,
 *           |  undone; nothing changed; the folder gone; many files,
 *           |  long and unbroken paths, right-to-left text, high
 *           |  contrast and Still.
 *  How      |  The real SurfaceHost on a stored `changes` surface with
 *           |  the live state seeded (nothing is read from Core).
 *           |  Night and Day come from the gallery.
 * ------------------------------------------------------------------
 */

import type { ChangesFile, ChangesLive, Surface } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na, never } from '../../../testbed/gallery/define';
import type { Strings } from '../../../testbed/gallery/types';
import { LiveSeed } from '../live';
import { SurfaceHost } from '../SurfaceHost';

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const stored = (): Surface => ({
  id: 'sf_0123456789abcdef',
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'changes',
  spec: {},
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-24T04:00:00.000Z',
  answered_at: null,
});

const files = (s: Strings, hard: boolean): ChangesFile[] => [
  { path: hard ? s.path : 'src/dates.ts', status: 'added', additions: 42, deletions: 0 },
  { path: hard ? `${s.unbroken}.ts` : 'src/index.ts', status: 'modified', additions: 6, deletions: 11 },
  { path: hard ? s.german : 'src/format.ts', status: 'modified', additions: 3, deletions: 3 },
  { path: 'src/old-dates.ts', status: 'deleted', additions: 0, deletions: 38 },
  { path: 'assets/logo.png', status: 'modified', additions: null, deletions: null },
];

const base = (f: ChangesFile[], over: Partial<ChangesLive> = {}): ChangesLive => {
  const known = f.filter((x) => x.additions !== null && x.deletions !== null);
  return {
    surface_id: 'sf_0123456789abcdef',
    run_id: 'run_1',
    rev: 0,
    mode: 'worktree',
    state: 'ready',
    files: f,
    files_more: 0,
    totals: {
      files: f.length,
      additions: known.length === f.length ? known.reduce((n, x) => n + (x.additions ?? 0), 0) : null,
      deletions: known.length === f.length ? known.reduce((n, x) => n + (x.deletions ?? 0), 0) : null,
    },
    worktree: {
      id: 'wt_1',
      branch: 'ancile/run1-date-helpers',
      base_branch: 'main',
      merge_target: null,
      merge_blocked: null,
      overlap: [],
      offers: ['merge', 'keep', 'discard'],
    },
    can_undo: false,
    note: null,
    ...over,
  };
};

const WT = base([]).worktree as NonNullable<ChangesLive['worktree']>;
const place = (f: ChangesFile[], over: Partial<ChangesLive> = {}) => base(f, over);

const show = (l: ChangesLive) => (
  <div style={{ padding: 8, minWidth: 0 }}>
    <LiveSeed.Provider value={l}>
      <SurfaceHost surface={stored()} />
    </LiveSeed.Provider>
  </div>
);

const noWt = (over: Partial<ChangesLive> = {}): Partial<ChangesLive> => ({
  worktree: null,
  mode: 'in_place',
  ...over,
});

export default defineStories({
  id: 'surfaces.changes',
  title: 'Surface: changes',
  minTile: [260, 560],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: (ctx) => {
      // The live state is asked for and has not come back yet.
      ctx.api('GET', '/surfaces/sf_0123456789abcdef/live', never);
      return (
        <div style={{ padding: 8, minWidth: 0 }}>
          <SurfaceHost surface={stored()} />
        </div>
      );
    },
    empty: () =>
      show(
        place([], {
          state: 'nothing',
          totals: { files: 0, additions: null, deletions: null },
          worktree: null,
          mode: 'none',
        }),
      ),
    error: () =>
      show(
        place([], {
          state: 'gone',
          totals: { files: 0, additions: null, deletions: null },
          worktree: null,
          mode: 'none',
        }),
      ),
    partial: (ctx) =>
      show(
        place(files(ctx.str, ctx.hard).slice(0, 2), {
          state: 'working',
          worktree: { ...WT, offers: [] },
        }),
      ),
    cancelled: (ctx) => show(place(files(ctx.str, ctx.hard).slice(0, 3))),
    offline: (ctx) => {
      // The request for the live state fails: the card shows what it was given.
      ctx.api('GET', '/surfaces/sf_0123456789abcdef/live', { error: { code: 'offline' } }, 503);
      return (
        <div style={{ padding: 8, minWidth: 0 }}>
          <SurfaceHost surface={stored()} />
        </div>
      );
    },
    private: (ctx) => (
      <div style={{ padding: 8, minWidth: 0 }}>
        <LiveSeed.Provider value={place(files(ctx.str, ctx.hard))}>
          <SurfaceHost surface={{ ...stored(), private: true }} />
        </LiveSeed.Provider>
      </div>
    ),
    noKey: na('Reading what a run changed calls no model, so there is no key to be missing.'),
    overBudget: na('Reading what a run changed calls no model, so it spends nothing.'),
    modelUnavailable: na('Reading what a run changed calls no model, so no model can be unavailable.'),

    working: (ctx) =>
      show(
        place(files(ctx.str, ctx.hard).slice(0, 3), {
          state: 'working',
          worktree: { ...WT, offers: [] },
        }),
      ),
    'ready-own-folder': (ctx) => show(place(files(ctx.str, ctx.hard))),
    'ready-overlap': (ctx) =>
      show(
        place(files(ctx.str, ctx.hard), {
          worktree: { ...WT, overlap: ['src/index.ts'] },
        }),
      ),
    'choose-branch': (ctx) =>
      show(
        place(files(ctx.str, ctx.hard), {
          worktree: { ...WT, merge_target: { started_on: 'main', now_on: 'feature-login' } },
        }),
      ),
    'merge-waits': (ctx) =>
      show(
        place(files(ctx.str, ctx.hard), {
          worktree: {
            ...WT,
            offers: ['merge', 'keep', 'discard'],
            merge_blocked:
              'A rebase is half done in your folder. Finish or abort it in the repository panel.',
          },
        }),
      ),
    'ready-in-place': (ctx) =>
      show(place(files(ctx.str, ctx.hard), noWt({ can_undo: true, note: '5 files put back.' }))),
    merged: (ctx) =>
      show(place(files(ctx.str, ctx.hard), { state: 'merged', worktree: { ...WT, offers: [] } })),
    kept: (ctx) => show(place(files(ctx.str, ctx.hard), { state: 'kept', worktree: { ...WT, offers: [] } })),
    discarded: (ctx) =>
      show(place(files(ctx.str, ctx.hard), { state: 'discarded', worktree: { ...WT, offers: [] } })),
    undone: (ctx) =>
      show(place([], noWt({ state: 'undone', totals: { files: 0, additions: null, deletions: null } }))),
    'many-files': () =>
      show(
        place(
          Array.from({ length: 40 }, (_, i) => ({
            path: `packages/utils/src/helpers/module-${i + 1}.ts`,
            status: 'modified' as const,
            additions: i + 1,
            deletions: i % 7,
          })),
          { files_more: 12, totals: { files: 52, additions: null, deletions: null } },
        ),
      ),
    'right-to-left': () => (
      <div dir="rtl">
        {show(place([{ path: 'مستند/التاريخ.ts', status: 'modified', additions: 4, deletions: 2 }]))}
      </div>
    ),
    'high-contrast': (ctx) => (
      <Attr name="data-contrast" value="high">
        {show(place(files(ctx.str, ctx.hard)))}
      </Attr>
    ),
    'reduced-motion': (ctx) => (
      <Attr name="data-motion" value="reduced">
        {show(place(files(ctx.str, ctx.hard)))}
      </Attr>
    ),
  },
});
