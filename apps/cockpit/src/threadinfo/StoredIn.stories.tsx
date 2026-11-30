/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Stored in
 *  Ref      |  CS1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The line in a thread's details that says where it is
 *           |  kept: only in Ancile, with a Claude Code copy, a copy
 *           |  that is yours from the terminal, an excluded folder,
 *           |  a copy answering now, a private notebook with an
 *           |  engine copy, a model-mode thread, and the read failing.
 * ------------------------------------------------------------------
 */

import { StoredIn as StoredInData } from '@nvx/contracts';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { StoredIn } from './StoredIn';

const sid = (n: number) => `0000000${n}-aaaa-bbbb-cccc-000000000000`;
const copy = (c: StoryCtx, n: number, over: Record<string, unknown> = {}) => ({
  engine: 'claude_code',
  session_id: sid(n),
  path: c.hard
    ? `/Users/${c.str.unbroken}/.claude/projects/${c.str.path}/${sid(n)}.jsonl`
    : `/home/me/.claude/projects/-work/${sid(n)}.jsonl`,
  exists: true,
  bytes: 48_213,
  cwd: '/work',
  made_here: true,
  keep: null,
  ...over,
});
const body = (c: StoryCtx, copies: ReturnType<typeof copy>[], over: Record<string, unknown> = {}) =>
  fixture(StoredInData, {
    ancile: { folder: c.hard ? `/Users/${c.str.unbroken}/AppData/Ancile/${c.str.path}` : '/home/me/.ancile' },
    engines: copies.length
      ? [{ engine: 'claude_code', folder: '/home/me/.claude', always_saves: true, copies }]
      : [],
    model_mode_only: false,
    private_flag: false,
    ...over,
  });
const show = (c: StoryCtx, data: unknown) => {
  c.api('GET', '/threads/*/stored-in', data);
  return (
    <div style={{ padding: 8 }}>
      <StoredIn threadId="thr_story" />
    </div>
  );
};

export default defineStories({
  id: 'threadinfo.stored-in',
  title: 'Stored in',
  minTile: [300, 520],
  maturity: 'draft',
  meta: { layer: 3, intent: 'inspect', attention: 'low' },
  states: {
    loading: (c) => {
      c.api('GET', '/threads/*/stored-in', never);
      return (
        <div style={{ padding: 8 }}>
          <StoredIn threadId="thr_story" />
        </div>
      );
    },
    empty: (c) => show(c, body(c, [])),
    error: na(
      'A failed read is the shared LoadFailed, drawn and checked in the state kit; this panel adds nothing to it.',
    ),
    partial: (c) => show(c, body(c, [copy(c, 1), copy(c, 2, { made_here: false, keep: 'yours' })])),
    cancelled: na('The clean-up asks first; closing that question changes nothing.'),
    offline: na(
      'Offline is the shared LoadFailed with its offline words, drawn and checked in the state kit.',
    ),
    private: (c) => show(c, body(c, [copy(c, 1)], { private_flag: true })),
    noKey: na('Reading where a thread is stored calls no model.'),
    overBudget: na('Reading where a thread is stored calls no model.'),
    modelUnavailable: na('Reading where a thread is stored calls no model.'),
    modelMode: (c) => show(c, body(c, [], { model_mode_only: true })),
    fileGone: (c) => show(c, body(c, [copy(c, 1, { exists: false, path: null, bytes: null })])),
    excludedAndBusy: (c) =>
      show(
        c,
        body(c, [
          copy(c, 1, { keep: 'excluded' }),
          copy(c, 2, { keep: 'busy' }),
          copy(c, 3, { keep: 'outside' }),
        ]),
      ),
  },
});
