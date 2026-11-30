/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Coming up
 *  Ref      |  ROADMAP SD1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The next-24-hours list in its states: the full list,
 *           |  nothing scheduled, a Controller that could not be
 *           |  reached (node schedules unknown, the rest listed), a
 *           |  node schedule read in another zone, and a run that is
 *           |  waiting because the window is hidden.
 *  How      |  Drawn from ComingUpList with fixtures checked against
 *           |  the contract, on the gallery's fixed clock.
 * ------------------------------------------------------------------
 */

import { ComingUp } from '@nvx/contracts';
import { defineStories, fixture, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ComingUpList } from './ComingUp';

const MEL = 'Australia/Melbourne';

const at = (c: StoryCtx, hours: number) => c.ago(-hours * 3_600_000);

const comingUp = (c: StoryCtx, over: Record<string, unknown> = {}) =>
  fixture(ComingUp, {
    zone: MEL,
    from: c.ago(0),
    until: at(c, 24),
    items: [
      {
        id: 'memory_backup',
        source: 'backup',
        title: 'Back up memory',
        words: 'Every hour',
        at: at(c, 1),
        later: [at(c, 2), at(c, 3), at(c, 4)],
        count: 24,
        zone: MEL,
        href: '/admin/automations',
        note: null,
      },
      {
        id: 'aut_1',
        source: 'automation',
        title: c.hard ? c.str.title : 'Morning brief',
        words: 'Every weekday at 09:00',
        at: at(c, 20),
        later: [],
        count: 1,
        zone: MEL,
        href: '/admin/automations',
        note: null,
      },
      {
        id: 'stale_sources',
        source: 'stale_check',
        title: 'Check links for changes',
        words: 'Every day at 04:00',
        at: at(c, 15),
        later: [],
        count: 1,
        zone: MEL,
        href: '/admin/automations',
        note: null,
      },
      {
        id: 'rul_1',
        source: 'node_schedule',
        title: 'Stop all nodes',
        words: 'Every day at 19:00',
        at: at(c, 6),
        later: [],
        count: 1,
        zone: MEL,
        href: '/compute',
        note: null,
      },
    ],
    unknown: [],
    ...over,
  });

const comingUpStories = defineStories({
  id: 'schedule.coming-up',
  title: 'Coming up',
  minTile: [360, 320],
  maturity: 'draft',
  meta: { layer: 2, intent: 'monitor', attention: 'low' },
  states: {
    loading: na(
      'The list is drawn from data the screen has already asked for; the screen shows its own skeleton.',
    ),
    empty: { render: (c) => <ComingUpList data={comingUp(c, { items: [] })} locale="en-GB" /> },
    error: na('A list that could not be loaded is the shared load-failed card, drawn by the screen.'),
    partial: {
      render: (c) => (
        <ComingUpList
          data={comingUp(c, {
            items: comingUp(c).items.filter((i) => i.source !== 'node_schedule'),
            unknown: [
              {
                source: 'node_schedule',
                reason:
                  'The Controller is not answering, so node schedules are not shown. Everything else is.',
              },
            ],
          })}
          locale="en-GB"
        />
      ),
    },
    cancelled: na('Nothing is started from this list.'),
    offline: na('Without Core there is no list; the screen shows the load-failed card.'),
    private: na('The list names automations and schedules, never what a private notebook holds.'),
    noKey: na('Reading what is scheduled does not use a provider key.'),
    overBudget: na('Reading what is scheduled spends nothing.'),
    modelUnavailable: na('No model is called to list the schedule.'),

    full: { render: (c) => <ComingUpList data={comingUp(c)} locale="en-GB" /> },
    otherZone: {
      render: (c) => (
        <ComingUpList
          data={comingUp(c, {
            items: comingUp(c).items.map((i) =>
              i.source === 'node_schedule' ? { ...i, zone: 'America/New_York' } : i,
            ),
          })}
          locale="en-GB"
        />
      ),
    },
    held: {
      render: (c) => (
        <ComingUpList
          data={comingUp(c, {
            items: comingUp(c).items.map((i, n) =>
              n === 1 ? { ...i, note: 'Waiting: it runs when the window opens.' } : i,
            ),
          })}
          locale="en-GB"
        />
      ),
    },
  },
});

export default comingUpStories;
