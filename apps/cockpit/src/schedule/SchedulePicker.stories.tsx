/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the schedule picker
 *  Ref      |  ROADMAP SD1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one picker every schedule uses, in its states: a
 *           |  plain pick, a phrase that was read, a phrase that was
 *           |  refused, a schedule read in another zone, a pick
 *           |  narrowed to daily and weekly, and one that cannot be
 *           |  used.
 *  How      |  The picker is drawn controlled, in a small harness, with
 *           |  the gallery's fixed clock and zones fixed so the words
 *           |  read the same everywhere.
 * ------------------------------------------------------------------
 */

import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { draftFromCron, type ScheduleMode } from './draft';
import { SchedulePicker } from './SchedulePicker';

const MEL = 'Australia/Melbourne';

function Demo({
  cron,
  zone = MEL,
  here = MEL,
  modes,
}: {
  cron: string;
  zone?: string;
  here?: string;
  modes?: ScheduleMode[];
}) {
  const [d, setD] = useState(() => draftFromCron(cron));
  return (
    <SchedulePicker
      value={d}
      onChange={setD}
      zone={zone}
      here={here}
      now={new Date()}
      locale="en-GB"
      {...(modes && { modes })}
    />
  );
}

const WORDS_BOX = 'input[placeholder="weekdays at 9"]';

const pickerStories = defineStories({
  id: 'schedule.picker',
  title: 'Schedule picker',
  minTile: [360, 540],
  maturity: 'draft',
  meta: { layer: 3, intent: 'write', attention: 'medium' },
  states: {
    loading: na('The picker needs no data; the zone it reads in comes from its parent.'),
    empty: { render: () => <Demo cron="0 9 * * *" /> },
    error: {
      render: () => <Demo cron="0 9 * * *" />,
      play: [{ do: 'type', target: WORDS_BOX, text: 'every 2 minutes' }],
    },
    partial: {
      render: () => <Demo cron="0 9 * * *" />,
      play: [{ do: 'type', target: WORDS_BOX, text: 'weekdays at 9' }],
    },
    cancelled: na('Nothing is sent from the picker; the dialog around it holds Cancel.'),
    offline: na('The next runs are worked out on this computer, with no call to Core.'),
    private: na('A schedule says when, never what; a private notebook reads it the same.'),
    noKey: na('Choosing a time does not use a provider key.'),
    overBudget: na('Choosing a time spends nothing.'),
    modelUnavailable: na('The words are read by rules, not a model.'),

    weekly: { render: () => <Demo cron="30 18 * * 1,3,5" /> },
    nextFive: {
      render: () => <Demo cron="0 9 * * 1-5" />,
      play: [{ do: 'click', target: '.sched__more' }],
    },
    custom: { render: (c: StoryCtx) => <Demo cron={c.hard ? '0 9 * * 1#1' : '0 9 1 * *'} /> },
    narrowed: { render: () => <Demo cron="0 22 * * *" modes={['daily', 'weekly']} /> },
    otherZone: { render: () => <Demo cron="0 19 * * 1-5" zone="America/New_York" /> },
    cannotUse: { render: () => <Demo cron="* * * * *" /> },
  },
});

export default pickerStories;
