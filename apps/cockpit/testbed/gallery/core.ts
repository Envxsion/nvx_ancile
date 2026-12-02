/**
 * ------------------------------------------------------------------
 *  Title    |  A quiet Core
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  What a connected shell asks for in the background, with
 *           |  the plainest true answer: no threads, no notebooks, no
 *           |  node, nothing running, the free edition. A story calls
 *           |  quietCore(ctx) first and then declares the calls its
 *           |  component is really about.
 *  How      |  Declarations added later win (network.ts), so a story
 *           |  overrides any of these by declaring the same call. The
 *           |  activity answer is checked against its contract.
 *           |  coreError() is Core's own error body, for a story that
 *           |  needs a call to fail in Core's words; coreDown() is a
 *           |  call that never reaches Core at all.
 * ------------------------------------------------------------------
 */

import { ActivityResponse, ClaudeCodeStatus, EmbeddingStatus } from '@nvx/contracts';
import { fixture } from './define';
import type { StoryCtx } from './types';

export function quietCore(c: StoryCtx): void {
  c.api('GET', '/threads', { items: [], next_cursor: null });
  // PX3: the gallery thread's composer asks for its lab mode; a chat thread is not a coding one, so the switch is not drawn.
  c.api('GET', '/threads/thr_gallery/lab-mode', {
    mode: 'build',
    engine: 'lab',
    running: false,
    coding: false,
    applies: 'now',
    says: 'Build mode: the agent may change files, and asks first.',
  });
  // W2: no tags and no bookmarks, which the message bar and Ctrl+K ask for.
  c.api('GET', '/bookmarks', { items: [] });
  c.api('GET', '/tags', { items: [] });
  c.api('GET', '/notebooks', { items: [] });
  c.api('GET', '/compute/status', { configured: false, reachable: false, sample: false, provider: null });
  // C2: this computer's guards: nothing is wrong, so the status bar draws no segment.
  c.api('GET', '/guard', {
    enabled: true,
    at: c.ago(0),
    memory: {
      level: 'ok',
      free_bytes: 9_000_000_000,
      total_bytes: 16_000_000_000,
      low_line_bytes: 2_400_000_000,
      critical_line_bytes: 1_280_000_000,
    },
    cpu_percent: 10,
    disks: [{ drive: 'C:', holds: 'Your data', free_bytes: 200_000_000_000, level: 'ok' }],
    disk_level: 'ok',
    disk_lines: { warn_bytes: 5_000_000_000, pause_bytes: 2_000_000_000 },
    waiting: [],
    strays: [],
    start_anyway_until: null,
  });
  c.api('GET', '/activity', fixture(ActivityResponse, { items: [], running: 0, import: null, at: c.ago(0) }));
  c.api('GET', '/routing', { items: [] });
  c.api('GET', '/license/details', { build: 'free', status: { tier: 'free' } });
  c.api('GET', '/memory/proposals', { items: [], pending: 0 });
  // AM1: the sidebar counts the mail waiting for each thread; none is.
  c.api('GET', '/mail/waiting', { by_thread: {} });
  c.api('GET', '/engines', { items: [] });
  // EH1a: no engine cards, so the model chip and picker have nothing extra to list.
  c.api('GET', '/engines/cards', { items: [] });
  c.api('GET', '/flows', { items: [] });
  c.api('GET', '/threads/trash', { items: [] });
  // RF1a: a notebook's scope shows its tools nobody uses; on a fresh install there are none.
  c.api('GET', '/notebooks/*/lean-context', {
    notebook_id: 'ntb_1',
    tier: 'balanced',
    private: false,
    left_out: [],
    pending: [],
    proposed: [],
    kept: [],
    saved_tokens: 0,
    can_undo: false,
    applied_at: null,
    last_active_at: null,
    rested: true,
  });
  // No embedding job: nothing is re-indexing, so Sources says nothing about it.
  c.api(
    'GET',
    '/knowledge/embeddings',
    fixture(EmbeddingStatus, {
      active_model_key: null,
      configured_model_key: null,
      reembed: {
        status: 'idle',
        target_model_key: null,
        total: 0,
        done: 0,
        percent: 0,
        error: null,
        started_at: null,
        finished_at: null,
        updated_at: null,
      },
    }),
  );
  // Claude Code is not installed here: the plainest true answer, so nothing in the shell waits on it.
  c.api(
    'GET',
    '/claude-code/status',
    fixture(ClaudeCodeStatus, {
      installed: false,
      version: null,
      path: null,
      version_ok: false,
      min_version: '2.1.0',
      signed_in: false,
      auth_method: null,
      plan: null,
      projects_dir: null,
      config_dir: null,
      install: { state: 'idle', error: null },
      sdk: { ready: false, version: null, error: null },
      settings: {},
    }),
  );
}

/** Core's error body (api.ts reads it): what happened, and what to do. */
export const coreError = (code: string, title: string, hint: string, retryable = false) => ({
  error: { code, title, hint, retryable, trace_id: '0'.repeat(32), attempts: [], context: {} },
});

/** A reply that throws: the browser's fetch fails, as when Core is not running. */
export const coreDown = (): never => {
  throw new TypeError('Failed to fetch');
};
