/**
 * ------------------------------------------------------------------
 *  Title    |  Settings rows: the sidebar's display, and the start card
 *  Ref      |  design note: calm chrome · docs/ux.md (The sidebar as a status board)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The rows behind the sidebar's Display menu (how threads
 *           |  are grouped, and which items a row's one quiet line
 *           |  may carry) and the row that brings the start card on
 *           |  Home back after it was dismissed.
 *  How      |  Specs like any other row; the registry's own row()
 *           |  turns them into entries. The Display menu is a view of
 *           |  these rows (it writes the same preferences), so the
 *           |  menu and Settings never disagree. Written here because
 *           |  settings-registry.ts is at its line limit (the ratchet
 *           |  in test/ratchets). The type is imported only for its
 *           |  shape, so there is no import cycle at run time.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

const META: readonly (readonly [string, string, string, readonly string[]])[] = [
  [
    'project',
    'Project',
    'The folder a Claude Code or lab thread works in, on its second line.',
    ['project name', 'folder on the row', 'which folder'],
  ],
  [
    'branch',
    'Branch',
    'The branch a finished run waits on, on its second line.',
    ['git branch on the row', 'branch name'],
  ],
  [
    'changes',
    'Changes',
    'How many lines a run added and removed, where the row ends.',
    ['diff stat', 'lines changed', 'plus and minus'],
  ],
  [
    'notebook',
    'Notebook',
    'The notebook of a thread listed outside it, on its second line.',
    ['notebook on the row', 'which notebook'],
  ],
  [
    'time',
    'Time',
    'How long ago a thread was worked in, where the row ends.',
    ['time on the row', 'when', 'how long ago'],
  ],
];

export const RAIL_SPECS: readonly Spec[] = [
  {
    id: 'look.railGroup',
    section: 'Layout and bars',
    level: 'more',
    label: 'Group sidebar threads',
    line: 'By status (needs you, failed, working, ready to review, done) or by notebook and date.',
    help: 'Automatic groups Claude Code and lab threads by status, which answers "what needs me" at a glance, and leaves chat threads by notebook and date. Also in the sidebar’s Display menu.',
    pref: 'layout.railGroup',
    control: {
      kind: 'choice',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'status', label: 'Everything by status' },
        { value: 'notebook', label: 'Notebook and date' },
      ],
    },
    phrases: [
      'group by status',
      'sidebar grouping',
      'sort threads by status',
      'needs you first',
      'group the sidebar',
      'status board',
    ],
  },
  ...META.map(
    ([k, label, line, phrases]): Spec => ({
      id: `look.railMeta.${k}`,
      section: 'Layout and bars',
      level: 'advanced',
      label: `Sidebar rows: ${label.toLowerCase()}`,
      line,
      help: 'A row shows at most one quiet line, and only the items that apply to it. Also in the sidebar’s Display menu.',
      pref: `layout.railMeta.${k}`,
      control: { kind: 'toggle' },
      phrases: ['sidebar row', 'what a row says', 'meta line', ...phrases],
    }),
  ),
  {
    id: 'notifications.startCard',
    section: 'Hints and tips',
    level: 'more',
    label: 'Start card on Home',
    line: 'The next step or two, until you have done them or sent the card away.',
    help: 'The card ticks itself off as you do each step and goes for good when the list is done. The full list stays in the guide under Getting started.',
    control: { kind: 'custom', id: 'startCard' },
    phrases: [
      'getting started',
      'first steps',
      'bring back the start card',
      'learn tiles',
      'checklist',
      'hide the checklist',
    ],
    related: ['notifications.helpReset'],
  },
];
