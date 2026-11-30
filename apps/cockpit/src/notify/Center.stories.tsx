/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the notification centre
 *  Ref      |  UX2 · NT2 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The centre (Center.tsx) with its chips and counts,
 *           |  narrowed to one kind of notice, empty, still loading,
 *           |  and with Do not disturb on and its choices open.
 *  How      |  A stage: the centre is fixed to the window. Chips and
 *           |  the moon button are pressed with real input.
 * ------------------------------------------------------------------
 */

import { dndForHours } from '@nvx/contracts/dnd';
import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { type Notice, useNotify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { Center } from './Center';

const KINDS = ['runs', 'approvals', 'sources', 'health', 'memory'] as const;

function centre(c: StoryCtx, opts: { n?: number; dnd?: boolean; history?: boolean } = {}) {
  quietCore(c);
  c.api(
    'GET',
    '/notifications',
    opts.history === false ? never : { items: [], unread: 0, next_cursor: null },
  );
  const n = opts.n ?? 9;
  const history: Notice[] = c.list(n, (i) => ({
    id: `n${i}`,
    level: i % 4 === 1 ? 'warn' : 'info',
    title: c.hard
      ? c.str.title
      : `${['Run finished', 'Asks to run a command', 'Source added', 'Core restarted', 'Memory saved'][i % 5]}`,
    ...(i % 2 === 0 ? { body: c.hard ? c.str.paragraph : 'Details are in the activity panel.' } : {}),
    at: Date.parse(c.ago(i * 600_000)),
    read: i > 4,
    category: KINDS[i % 5] as Notice['category'],
  }));
  useNotify.setState({ toasts: [], history });
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      notifications: {
        ...DEFAULT_PREFERENCES.notifications,
        ...(opts.dnd ? { dnd: dndForHours(false, 1) } : {}),
      },
    }),
  });
  useUi.setState({ centerOpen: true });
  return <Center />;
}

const stage = { fill: true, at: ['tl'] } as const;
const openDnd: Step[] = [{ do: 'click', target: 'button[aria-label="Do not disturb"]', page: true }];
const pickRuns: Step[] = [{ do: 'click', target: '.center__chips .chip:nth-child(2)', page: true }];

export default defineStories({
  id: 'notify.centre',
  title: 'Notification centre',
  minTile: [280, 240],
  maturity: 'draft',
  meta: { layer: 4, intent: 'monitor', attention: 'medium' },
  states: {
    loading: { render: (c) => centre(c, { n: 0, history: false }), stage },
    empty: { render: (c) => centre(c, { n: 0 }), stage },
    error: na('A notice is something that already happened; the centre has no failing read of its own.'),
    partial: { render: (c) => centre(c), stage },
    cancelled: na('Nothing here can be started, so nothing can be cancelled.'),
    offline: na('Notices already received stay listed; Core is not needed to read them.'),
    private: na('A notice never carries notebook content.'),
    noKey: na('No model is called.'),
    overBudget: na('No model is called.'),
    modelUnavailable: na('No model is called.'),

    filtered: { render: (c) => centre(c), play: pickRuns, stage },
    filteredNone: {
      render: (c) => centre(c, { n: 3 }),
      play: [{ do: 'click', target: '.center__chips .chip:nth-child(5)', page: true }],
      stage,
    },
    doNotDisturb: { render: (c) => centre(c, { dnd: true }), play: openDnd, stage },
  },
});
