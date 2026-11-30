/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: setting rows
 *  Ref      |  LI1 · docs/testing.md (States gallery) · ST1 §4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One registry row (SettingRow.tsx) with a switch, a
 *           |  choice, a slider, swatches and a list, in the states a
 *           |  row can be in: plain, changed, with a help mark, with a
 *           |  note, locked while Core is away, a private notebook's
 *           |  note, a Pro block, and words that run long.
 *  How      |  Tiles. The row's name and line are the registry's; the
 *           |  hard data sets swap in the words that break layouts.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { entryById, type SettingEntry } from '@nvx/contracts/settings-registry';
import type { ReactNode } from 'react';
import { quietCore } from '../../../testbed/gallery/core';
import { defineStories, na } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { useChangeLog } from '../../settings/changeLog';
import { usePrefs } from '../../state/prefs';
import { type RowFlags, SettingRow } from './SettingRow';
import { declareCore } from './Settings.fixtures';

const row = (id: string): SettingEntry => {
  const e = entryById(id);
  if (!e) throw new Error(`No setting called ${id}`);
  return e;
};

function Rows({ children }: { children: ReactNode }) {
  return (
    <div className="st-tile">
      <div className="st-rows">{children}</div>
    </div>
  );
}

function seed(c: StoryCtx, patch?: Partial<Preferences['appearance']>) {
  quietCore(c);
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      appearance: { ...DEFAULT_PREFERENCES.appearance, ...patch },
    }),
  });
  useChangeLog.setState({ entries: [] });
}

const flags: Pick<RowFlags, 'away' | 'privateOpen'> = { away: false, privateOpen: false };

/** The row with the registry's words, or the breaking ones in the hard data sets. */
const worded = (c: StoryCtx, id: string): SettingEntry => {
  const e = row(id);
  return c.hard ? { ...e, label: c.str.german, line: c.str.paragraph } : e;
};

export default defineStories({
  id: 'settings.row',
  title: 'Setting rows',
  minTile: [240, 680],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('A row draws at once from the saved preferences; the page has nothing to wait for.'),
    empty: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={worded(c, 'look.grain')} {...flags} />
        </Rows>
      );
    },
    error: na(
      'Settings save to the browser at once; a failed sync shows in the connection banner, not in a row.',
    ),
    partial: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={worded(c, 'look.effects')} {...flags} />
          <SettingRow entry={worded(c, 'look.size')} {...flags} />
        </Rows>
      );
    },
    cancelled: na('A change applies at once and Undo puts it back; there is nothing in flight to cancel.'),
    offline: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={worded(c, 'reading.textSize')} away privateOpen={false} />
          <SettingRow entry={worded(c, 'look.size')} away privateOpen={false} />
        </Rows>
      );
    },
    private: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={worded(c, 'notifications.kind.approvals')} away={false} privateOpen />
        </Rows>
      );
    },
    noKey: na('A setting row does not use a provider key.'),
    overBudget: na('A setting row does not spend anything.'),
    modelUnavailable: na('A setting row does not call a model.'),

    changed: (c) => {
      seed(c, { zoom: 1.2, grain: true });
      useChangeLog.setState({
        entries: [
          {
            id: 'c1',
            at: c.ago(12 * 60_000),
            path: 'appearance.grain',
            scope: 'everywhere',
            from: false,
            to: true,
            author: { kind: 'you' },
            via: 'palette',
            undoes: null,
            temporary: false,
            synced: true,
          },
        ],
      });
      return (
        <Rows>
          <SettingRow entry={worded(c, 'look.grain')} {...flags} />
        </Rows>
      );
    },
    withHelp: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={worded(c, 'look.surfaces')} {...flags} />
        </Rows>
      );
    },
    note: (c) => {
      seed(c, { grain: true, material: 'glass' });
      usePrefs.setState((s) => ({
        prefs: Preferences.parse({
          ...s.prefs,
          accessibility: { ...s.prefs.accessibility, transparency: 'reduced' },
        }),
      }));
      return (
        <Rows>
          <SettingRow entry={worded(c, 'look.grain')} {...flags} />
        </Rows>
      );
    },
    wide: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={worded(c, 'look.accent')} {...flags} />
          <SettingRow entry={worded(c, 'reading.copyFormat')} {...flags} />
        </Rows>
      );
    },
    proLocked: (c) => {
      seed(c);
      return (
        <Rows>
          <SettingRow entry={row('look.themeStudio')} {...flags} />
        </Rows>
      );
    },
    panelGlance: (c) => {
      seed(c);
      declareCore(c);
      return (
        <Rows>
          <SettingRow entry={row('models.apiKeys')} glance {...flags} />
        </Rows>
      );
    },
  },
});
