/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Settings, Backups and the tested restore
 *  Ref      |  DR1 · UR3 (contracts/recovered.ts backupsStatus) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Backups row in every state: no backup yet, never
 *           |  tested, passed, failed (with what to do), running, and
 *           |  paused while memory or disk is low.
 *  How      |  BackupsView is drawn with fixed data inside a settings
 *           |  column, so the check measures it at three widths in
 *           |  both worlds. Nothing here calls Core.
 * ------------------------------------------------------------------
 */

import { RestoreTest, RestoreTestStatus } from '@nvx/contracts/recovery';
import { defineStories, fixture, na } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { backupsStatus } from '../../contracts/recovered';
import { BackupsView } from './BackupsBlock';

const NOW = new Date('2026-11-13T07:30:00Z');
const FOLDER = 'C:\\Users\\Ana\\AppData\\Local\\NVX Ancile\\backups';
const iso = (minsAgo: number) => new Date(NOW.getTime() - minsAgo * 60_000).toISOString();

const checks = (ok: boolean) => [
  { name: 'Restore', ok: true, detail: 'The backup restored into a scratch database' },
  { name: 'Schema version', ok: true, detail: 'at 0075_efficiency.sql' },
  {
    name: 'Row counts',
    ok,
    detail: ok
      ? "212 tables match the backup's list"
      : 'core.messages has 1180 rows, the backup listed 1203 to 1203',
  },
  { name: 'A sample read', ok: true, detail: '3 tables read' },
];

const test = (over: Partial<RestoreTest>) =>
  fixture(RestoreTest, {
    at: iso(6 * 24 * 60),
    backup: 'ancile-20261107-0600-scheduled.dump',
    state: 'passed',
    took_ms: 4200,
    checks: checks(true),
    failure: null,
    ...over,
  });

const status = (over: Record<string, unknown>) =>
  fixture(RestoreTestStatus, {
    last: null,
    running: false,
    paused: null,
    newest_backup: { name: 'ancile-20261107-0600-scheduled.dump', created_at: iso(6 * 24 * 60 + 5) },
    next_due: null,
    ...over,
  });

const column = (c: StoryCtx, s: ReturnType<typeof status>, count = 4) => (
  <div className="st-panel" style={{ minWidth: 0 }}>
    <BackupsView status={s} count={count} folder={c.hard ? c.str.path : FOLDER} now={NOW} />
  </div>
);

export default defineStories({
  id: 'backups.status',
  title: 'Backups and the tested restore',
  minTile: [320, 320],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low' },
  contract: backupsStatus,
  states: {
    partial: na('A test is whole or failed: a half-finished one shows as running.'),
    cancelled: na('Cancel the test stops it and the sentence goes back to the last result.'),
    private: na('A backup holds everything and the row names none of it.'),
    noKey: na('Backups use no provider key.'),
    overBudget: na('Backups do not spend.'),
    modelUnavailable: na('Backups call no model.'),
    loading: na('The Settings block shows a skeleton until Core answers; that is the shared skeleton.'),
    error: na('The Settings block shows the shared "could not load" row with Try again.'),
    offline: na('With Core away the app shows its own away state.'),

    empty: (c) => column(c, status({ newest_backup: null }), 0),
    neverTested: (c) => column(c, status({})),
    passed: (c) => column(c, status({ last: test({}) })),
    failed: (c) =>
      column(
        c,
        status({
          last: test({
            at: iso(40),
            state: 'failed',
            checks: checks(false),
            failure: {
              title: 'The latest backup restored, but a check failed: Row counts',
              hint: 'Back up now and test again. The old backup is kept.',
            },
          }),
        }),
      ),
    running: (c) => column(c, status({ running: true, last: test({}) })),
    paused: (c) =>
      column(
        c,
        status({ paused: 'Memory is low, so the test is waiting.', last: test({ at: iso(8 * 24 * 60) }) }),
      ),
  },
});
