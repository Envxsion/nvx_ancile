/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Background jobs
 *  Ref      |  UR3 · SK1 §3 · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The five rows of Settings › Models › Background jobs
 *           |  in every state the contract lists: Automatic with no
 *           |  record, with the signal layer's evidence, a tier or a
 *           |  model chosen, a choice that could not be followed, no
 *           |  model ready, a row a team policy fixed, loading, an
 *           |  error, Core away, a private notebook, and long words.
 *  How      |  Tiles of real SettingRow components over Core fixtures
 *           |  (Settings.fixtures.ts `jobs`), so the words are the
 *           |  registry's and the lines are what Core sends.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { entryById, type SettingEntry } from '@nvx/contracts/settings-registry';
import { quietCore } from '../../../testbed/gallery/core';
import { defineStories, na, never } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { settingsJobs } from '../../contracts/jobs';
import { useChangeLog } from '../../settings/changeLog';
import { usePrefs } from '../../state/prefs';
import { SettingRow } from './SettingRow';
import { declareCore, type JobsCase } from './Settings.fixtures';

const IDS = ['factcheck', 'titles', 'memory', 'triage', 'web'] as const;

const row = (c: StoryCtx, id: string): SettingEntry => {
  const e = entryById(`models.job.${id}`);
  if (!e) throw new Error(`No setting called models.job.${id}`);
  return c.hard ? { ...e, label: c.str.german, line: c.str.paragraph } : e;
};

function tile(
  c: StoryCtx,
  o: { kind?: JobsCase; away?: boolean; privateOpen?: boolean; wait?: boolean; fail?: boolean } = {},
) {
  quietCore(c);
  declareCore(c, { jobs: o.kind ?? 'auto' });
  if (o.wait) c.api('GET', '/models/jobs', never);
  if (o.fail) c.api('GET', '/models/jobs', { error: { code: 'internal' } }, 500);
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  return (
    <div className="st-tile">
      <div className="st-rows">
        {IDS.map((id) => (
          <SettingRow
            key={id}
            entry={row(c, id)}
            away={o.away === true}
            privateOpen={o.privateOpen === true}
          />
        ))}
      </div>
    </div>
  );
}

export default defineStories({
  id: 'settings.jobs',
  title: 'Background jobs (Settings)',
  minTile: [320, 880],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  contract: settingsJobs,
  states: {
    loading: (c) => tile(c, { wait: true }),
    empty: (c) => tile(c),
    error: (c) => tile(c, { fail: true }),
    partial: na('The status comes whole from Core, or not at all (the error state).'),
    cancelled: na('A choice saves at once and Undo puts it back; nothing is in flight to cancel.'),
    offline: (c) => tile(c, { away: true }),
    private: (c) => tile(c, { privateOpen: true }),
    noKey: (c) => tile(c, { kind: 'none' }),
    overBudget: na('Choosing a model does not spend anything; each job keeps its own daily cap.'),
    modelUnavailable: (c) => tile(c, { kind: 'fell_back' }),
    hardText: (c) => tile(c, { kind: 'evidence' }),
    evidence: (c) => tile(c, { kind: 'evidence' }),
    chosen: (c) => tile(c, { kind: 'chosen' }),
    fellBack: (c) => tile(c, { kind: 'fell_back' }),
    noModel: (c) => tile(c, { kind: 'none' }),
    locked: (c) => tile(c, { kind: 'locked' }),
  },
});
