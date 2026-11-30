/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the sidebar as a status board
 *  Ref      |  design note: calm chrome · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The sidebar with Claude Code and lab threads grouped by
 *           |  status (Needs you, Failed, Working, Ready to review,
 *           |  Done), each with its count and none drawn empty; a busy
 *           |  day with every state and chat threads beside them; a
 *           |  long Done list folded to the newest eight; chat threads
 *           |  only (today's grouping, nothing asked of the board);
 *           |  everything grouped by status; the Display menu open; a
 *           |  filter typed; loading, empty and a failed read.
 *  How      |  The real Rail in a sidebar-shaped box, over the answers
 *           |  Core would send for /threads, /notebooks and
 *           |  /fleet/board (the last checked against its contract).
 *           |  The Display menu and the filter are driven with real
 *           |  input.
 * ------------------------------------------------------------------
 */

import { FleetBoard } from '@nvx/contracts';
import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { Rail } from './Rail';
import { RailDisplay } from './RailDisplay';

type Group = 'auto' | 'status' | 'notebook';

const min = (m: number) => new Date(Date.parse('2026-11-25T10:00:00.000Z') - m * 60_000).toISOString();

function thread(id: string, title: string, ago: number, extra: Record<string, unknown> = {}, settings = {}) {
  return {
    id,
    title,
    notebook_id: null,
    active_head_id: null,
    settings,
    pinned_at: null,
    archived_at: null,
    created_at: min(ago + 60),
    updated_at: min(ago),
    branches: 1,
    live: false,
    waiting: false,
    unread: false,
    ...extra,
  };
}

const code = (cwd: string) => ({
  claude_code: { session_id: 'sess', cwd, last_uuid: null, synced_at: min(0) },
});

function card(thread_id: string, state: string, column: string, ago: number, extra: object = {}) {
  return {
    type: 'run' as const,
    card: {
      run_id: `run_${thread_id}`,
      kind: 'engine',
      engine: 'claude_code',
      models: ['anthropic/claude-sonnet-5-5'],
      column,
      state,
      title: null,
      notebook_id: null,
      notebook_name: null,
      notebook_gone: false,
      thread_id,
      private: false,
      extension_id: null,
      at: min(ago),
      active_ms: 60_000,
      burst: null,
      need: null,
      ...extra,
    },
  };
}

type Item = ReturnType<typeof card>;
function boardOf(items: Item[]) {
  const by = (id: string) => items.filter((i) => i.card.column === id);
  return fixture(FleetBoard, {
    columns: (['needs_you', 'working', 'done', 'idle'] as const).map((id) => ({
      id,
      total: by(id).length,
      items: by(id),
      more: false,
    })),
    facets: { notebooks: [], engines: [], models: [], kinds: [] },
    generated_at: min(0),
    done_days: 3,
    capped: false,
  });
}

const approval = {
  kind: 'approval',
  approval_id: 'apr_1',
  tier: 'gated',
  tool: 'bash',
  action: 'run',
  resource: 'npm test',
  why: null,
  expires_at: null,
  more: 0,
};
const merge = { kind: 'merge', worktree_id: 'wt_1', branch: 'ancile/fix-login', interrupted: false };

/** One engine thread in each state, and two chat threads. */
function busyDay(c: StoryCtx) {
  const names = c.hard
    ? [c.str.sentence, c.str.paragraph, c.str.sentence, c.str.sentence, c.str.sentence]
    : [
        'Fix the login page',
        'Migrate the schema',
        'Write the release note',
        'Review the retry change',
        'Tidy the docs',
      ];
  const threads = [
    thread('thr_ask', names[0] ?? '', 4, {}, code('C:\\code\\nvx_ancile')),
    thread('thr_fail', names[1] ?? '', 14, {}, code('C:\\code\\nvx_site')),
    thread('thr_work', names[2] ?? '', 2, { live: true }, code('C:\\code\\nvx_ancile')),
    thread('thr_review', names[3] ?? '', 25, { unread: true }, code('C:\\code\\nvx_ancile')),
    thread('thr_done', names[4] ?? '', 130, {}, code('C:\\code\\nvx_notes')),
    thread('thr_chat1', 'Compare the two battery sheets', 9),
    thread('thr_chat2', 'What did the contract say about notice?', 60 * 30),
  ];
  const board = boardOf([
    card('thr_ask', 'approval', 'needs_you', 4, { need: approval }),
    card('thr_fail', 'failed', 'done', 14),
    card('thr_work', 'working', 'working', 2),
    card('thr_review', 'merge', 'needs_you', 25, { need: merge }),
    card('thr_done', 'done', 'done', 130),
  ]);
  return { threads, board };
}

interface Opts {
  threads?: unknown[];
  board?: unknown;
  group?: Group;
  loading?: boolean;
  failed?: boolean;
  noBoard?: boolean;
}

function sidebar(c: StoryCtx, o: Opts = {}) {
  quietCore(c);
  useUi.setState({ demo: false, railOpen: true });
  const base = DEFAULT_PREFERENCES;
  usePrefs.setState({
    prefs: Preferences.parse({ ...base, layout: { ...base.layout, railGroup: o.group ?? 'auto' } }),
  });
  if (o.loading) c.api('GET', '/threads', never);
  else if (o.failed)
    c.api(
      'GET',
      '/threads',
      coreError('request.failed', 'Threads could not be read', 'Try again.', true),
      500,
    );
  else c.api('GET', '/threads', { items: o.threads ?? [], next_cursor: null });
  if (o.board) c.api('GET', '/fleet/board', o.board);
  else if (o.noBoard)
    c.api('GET', '/fleet/board', coreError('http.not_found', 'Not found', 'An older Core.', false), 404);
  // The Rail asks for a run's changes only for a row that is drawn; none changed here.
  c.api('GET', '/worktrees', { items: [] });
  // Notebooks of one repository the person chose to show together: none are.
  c.api('GET', '/claude-code/notebook-links', { groups: [] });
  return (
    <div className="story-rail" style={{ height: 360, width: '100%', display: 'grid' }}>
      <Rail />
    </div>
  );
}

function many(n: number) {
  const threads = Array.from({ length: n }, (_, i) =>
    thread(`thr_d${i}`, `Finished run ${i + 1}`, 120 + i * 20, {}, code(`C:\\code\\project_${i % 4}`)),
  );
  return { threads, board: boardOf(threads.map((t, i) => card(t.id, 'done', 'done', 120 + i * 20))) };
}

const stage = { fill: false, width: 320, at: ['tl', 'br'] } as const;

export default defineStories({
  id: 'shell.rail',
  title: 'Sidebar: the status board',
  minTile: [240, 360],
  maturity: 'draft',
  meta: { layer: 1, intent: 'monitor', attention: 'medium' },
  states: {
    loading: (c) => sidebar(c, { loading: true }),
    empty: (c) => sidebar(c, {}),
    error: (c) => sidebar(c, { failed: true }),
    partial: (c) => {
      const { threads, board } = busyDay(c);
      return sidebar(c, { threads, board });
    },
    cancelled: na(
      'The sidebar starts nothing of its own; a move or an archive has its own notice with Undo.',
    ),
    offline: (c) => {
      const { threads } = busyDay(c);
      // Core is reachable for the list but the board is not: the groups fall back to each thread's own flags.
      return sidebar(c, { threads, noBoard: true });
    },
    private: na(
      'The sidebar shows titles and folder names the person already sees; a private notebook is marked on its own row.',
    ),
    noKey: na('No model is called here.'),
    overBudget: na('The sidebar spends nothing, so there is no limit for it to be over.'),
    modelUnavailable: na('No model is called here.'),

    // CC1: every state, and chat threads beside them.
    everything: (c) => {
      const { threads, board } = busyDay(c);
      return sidebar(c, { threads, board });
    },
    doneFolded: (c) => {
      const { threads, board } = many(c.hard ? 40 : 14);
      return sidebar(c, { threads, board });
    },
    chatOnly: (c) =>
      sidebar(c, {
        threads: [
          thread('thr_a', 'Compare the two battery sheets', 9),
          thread('thr_b', 'What did the contract say about notice?', 60 * 30),
          thread('thr_c', 'Plan the Lisbon trip', 60 * 60),
        ],
      }),
    allByStatus: (c) => {
      const { threads, board } = busyDay(c);
      return sidebar(c, { threads, board, group: 'status' });
    },
    byNotebook: (c) => {
      const { threads, board } = busyDay(c);
      return sidebar(c, { threads, board, group: 'notebook' });
    },
    // The menu on its own, as the sidebar's head draws its button: the whole sidebar closes itself in a window as
    // narrow as 400 px (it is an overlay there), and the menu must be reachable at every window.
    displayMenu: {
      render: (c) => {
        quietCore(c);
        usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
        return (
          <div className="rail__head">
            <RailDisplay />
          </div>
        );
      },
      play: [{ do: 'click', target: 'button[aria-label="Display"]' }],
      stage,
    },
    filtered: {
      render: (c) => {
        const { threads, board } = busyDay(c);
        return sidebar(c, { threads, board });
      },
      play: [{ do: 'type', target: 'input[aria-label="Filter notebooks and threads"]', text: 'review' }],
    },
  },
});
