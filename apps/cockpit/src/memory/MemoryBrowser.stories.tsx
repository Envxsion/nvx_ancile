/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: memory browser and its entries
 *  Ref      |  LI1 · docs/testing.md (States gallery) · M6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What NVX Ancile remembers (MemoryBrowser.tsx): the file
 *           |  list and, beside it, one file's entries: learned ones
 *           |  with the gilt seal and a confidence bar, earlier
 *           |  beliefs folded under the live ones, guides, an empty
 *           |  file, a file that will not load and one whose refresh
 *           |  failed. M6's one-entry changes: the row menu, editing
 *           |  in place (and too long to save), the conflict when the
 *           |  file changed under the edit, a remove that clashed, the
 *           |  move picker, the question asked before a private
 *           |  notebook's entry is moved to a file every notebook
 *           |  reads, an entry that is the person's own words (no
 *           |  seal), a long entry, and a guide, which holds none.
 *  How      |  Core's memory routes are declared from the contract's
 *           |  own schemas, so the fixtures cannot drift from them;
 *           |  M6's occurrence, by_you and notebook fields are filled.
 *           |  Each M6 state is reached with real clicks and typing.
 * ------------------------------------------------------------------
 */

import { MemoryFileContent, MemoryFileList } from '@nvx/contracts';
import { coreDown, coreError } from '../../testbed/gallery/core';
import { defineStories, fixture, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { memoryKeys, useMemoryUi } from './api';
import { MemoryBrowser } from './MemoryBrowser';

const SHA = 'a'.repeat(40);

const entry = (c: StoryCtx, i: number, over: Record<string, unknown> = {}) => ({
  key: `m:${i}`,
  text:
    i === 0
      ? c.str.sentence
      : i === 1
        ? c.str.unbroken
        : i === 2
          ? c.str.paragraph
          : `Prefers short answers with the figure first (${i}).`,
  section: i % 5 === 4 ? 'Style' : 'Preferences',
  superseded: false,
  confidence: i % 3 === 0 ? 0.62 + (i % 4) / 10 : null,
  src: i % 2 === 0 ? 'msg_01J9ZK000000000000000000A1' : null,
  at: '2026-10-19',
  superseded_by: null,
  // M6: which twin it is, and whether the words are the person's own (no gilt seal).
  occurrence: 0,
  by_you: false,
  state: 'confirmed',
  state_reason: null,
  source_label: 'you',
  links: [],
  valid_from: null,
  valid_to: null,
  cites: null,
  ...over,
});

/** M10: entry i wears this state: suggested, observed, a disputed pair, stale (file changed), refuted, then confirmed. */
function stateOf(i: number): Record<string, unknown> {
  switch (i) {
    case 0:
      return {
        text: 'Likes short answers with the figure first.',
        state: 'suggested',
        source_label: 'observed',
      };
    case 1:
      return { text: 'Reviews pull requests on Fridays.', state: 'observed', source_label: 'observed' };
    case 2:
      return {
        text: 'Writes dates day first.',
        state: 'disputed',
        state_reason: 'Another entry contradicts this one. Choose which holds.',
        links: [{ kind: 'contradicts', key: 'm:3' }],
      };
    case 3:
      return {
        text: 'Writes dates month first.',
        state: 'disputed',
        state_reason: 'Another entry contradicts this one. Choose which holds.',
        links: [{ kind: 'contradicts', key: 'm:2' }],
        source_label: 'inferred',
      };
    case 4:
      return {
        text: 'Routes are set up in the config file.',
        state: 'stale',
        state_reason: 'The file changed since this was written.',
        cites: { path: 'src/routes.ts', hash: '9f2c1ab' },
        source_label: 'observed',
      };
    case 5:
      return {
        text: 'Uses tabs for indentation.',
        state: 'refuted',
        state_reason: 'You said this is not true.',
      };
    case 6:
      return { text: 'Works from the Lisbon office.', state: 'confirmed', valid_to: '2027-06-30' };
    default:
      return { text: 'Prefers metric units.' };
  }
}

const files = (c: StoryCtx, userEntries: number) =>
  fixture(MemoryFileList, {
    head: SHA,
    items: [
      {
        path: 'AGENTS.md',
        kind: 'agents',
        title: 'House rules',
        version: SHA,
        updated_at: c.ago(9 * 86_400_000),
        bytes: 900,
        entries: 4,
        auto: false,
      },
      {
        path: 'USER.md',
        kind: 'user',
        title: c.hard ? c.str.title : 'About you',
        version: SHA,
        updated_at: c.ago(3_600_000),
        bytes: 2400,
        entries: userEntries,
        auto: true,
      },
      {
        path: 'projects/depot.md',
        kind: 'projects',
        title: c.hard ? c.str.person : 'Kingsford depot',
        version: SHA,
        updated_at: c.ago(86_400_000),
        bytes: 1800,
        entries: 6,
        auto: true,
        notebook: {
          id: 'nbk_01J9ZK0000000000000000DEPO',
          title: 'Kingsford depot',
          private: true,
          gone: false,
        },
      },
      {
        path: 'failures/lessons.md',
        kind: 'failures',
        title: 'Lessons',
        version: SHA,
        updated_at: c.ago(5 * 86_400_000),
        bytes: 600,
        entries: 2,
        auto: true,
      },
      {
        path: 'README.md',
        kind: 'other',
        title: 'README',
        version: SHA,
        updated_at: c.ago(30 * 86_400_000),
        bytes: 300,
        entries: 0,
        auto: false,
      },
    ],
  });

function declare(
  c: StoryCtx,
  o: {
    entries?: number;
    old?: number;
    empty?: boolean;
    long?: boolean;
    byYou?: boolean;
    /** M10: entries wearing every state, with one disputed pair. */
    states?: boolean;
  } = {},
) {
  const live = o.empty
    ? []
    : c.list({ normal: o.entries ?? 5, hard: o.entries ?? 12 }, (i) =>
        entry(c, i, {
          ...(o.states ? stateOf(i) : {}),
          ...(i === 0 && o.long
            ? { text: `${c.str.paragraph} ${c.str.paragraph}`.repeat(4).slice(0, 1990) }
            : {}),
          ...(i === 1 && o.byYou ? { by_you: true, confidence: null, src: null } : {}),
        }),
      );
  const old = c.list(o.old ?? 0, (i) =>
    entry(c, 100 + i, { superseded: true, superseded_by: 'm:0', confidence: 0.4 }),
  );
  const content = (path: string, entries: unknown[]) =>
    fixture(MemoryFileContent, { path, content: '# File\n', version: SHA, entries });
  c.api('GET', '/memory/files', files(c, live.length));
  c.api('GET', '/memory/files/USER.md', () => content('USER.md', [...live, ...old]));
  c.api('GET', '/memory/files/AGENTS.md', () => content('AGENTS.md', live.slice(0, 2)));
  c.api('GET', '/memory/files/projects/depot.md', () => content('projects/depot.md', live.slice(0, 3)));
  c.api('GET', '/memory/files/README.md', () => content('README.md', []));
  c.api('GET', '/memory/proposals', { items: [], pending: 0 });
}

/** Core's 409 for a change that clashed with one made meanwhile, with the entry's two wordings (M6). */
const clash = (c: StoryCtx, op: 'edit' | 'move' | 'delete') => {
  const body = coreError(
    'memory.conflict',
    'This entry changed while you were editing it',
    'Choose which wording to keep.',
  );
  return {
    error: {
      ...body.error,
      context: {
        entry: {
          op,
          key: 'm:0',
          occurrence: 0,
          was: c.str.sentence,
          now: c.hard ? c.str.paragraph : 'Prefers short answers, figure first, no preamble.',
          yours: op === 'edit' ? `${c.str.sentence} (my change)` : '',
          now_by: 'ancile',
        },
      },
    },
  };
};

/** Typed after a 1,990-character entry: past the 2,000 a person may write, so Save stays off. */
const TOO_LONG = 'x'.repeat(30);
const EDIT_BOX = 'textarea[aria-label="Edit entry"]';
const hoverRow: Step[] = [{ do: 'hover', target: 'li.mem-entry' }];
const startEdit: Step[] = [...hoverRow, { do: 'click', target: 'button[aria-label="Edit entry"]' }];
const openMenu: Step[] = [...hoverRow, { do: 'click', target: 'button[aria-label="More for this entry"]' }];
const pickMove: Step[] = [
  ...openMenu,
  { do: 'click', target: '[role=menuitem][aria-label^="Move"]', page: true },
  { do: 'wait', ms: 300 },
];
const pickFile: Step[] = [
  ...pickMove,
  { do: 'click', target: '[cmdk-item]:not([data-disabled="true"])', page: true },
];

const browser = (c: StoryCtx, o?: Parameters<typeof declare>[1], path?: string) => {
  declare(c, o);
  // The open file is global state: every story starts on the default file, not where the last one left off.
  useMemoryUi.setState({ path: path ?? null, tab: 'files' });
  return <MemoryBrowser />;
};

export default defineStories({
  id: 'memory.entry',
  title: 'Memory browser',
  minTile: [360, 280],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: (c) => {
      c.api('GET', '/memory/files', never);
      return <MemoryBrowser />;
    },
    empty: (c) => browser(c, { empty: true }),
    error: (c) => {
      c.api(
        'GET',
        '/memory/files',
        coreError(
          'memory.repo_missing',
          'The memory folder could not be read',
          'Check that the data folder is where Settings says, then try again.',
        ),
        404,
      );
      return <MemoryBrowser />;
    },
    partial: (c) => browser(c, { entries: 6, old: 3 }),
    cancelled: na(
      'Escape in the edit box sends nothing and Undo is the toast (notify.toast); the browser has no cancelled state of its own.',
    ),
    offline: (c) => {
      c.api('GET', '/memory/files', coreDown);
      return <MemoryBrowser />;
    },
    private: {
      render: (c) => {
        c.api(
          'POST',
          '/memory/entries/move',
          coreError(
            'memory.move_widens',
            "This would share a private notebook's entry more widely",
            'Moving it to About you makes it available in every notebook. Confirm to move it.',
          ),
          409,
        );
        return browser(c, { entries: 4 }, 'projects/depot.md');
      },
      play: pickFile,
    },
    noKey: na('Reading and editing memory needs no provider key; capture does, and says so in the inbox.'),
    overBudget: na('Reading and editing memory does not spend anything.'),
    modelUnavailable: na('Reading and editing memory does not call a model.'),

    entries: (c) => browser(c),
    stale: (c) => {
      declare(c);
      c.query(memoryKeys.files, files(c, 5), { stale: true });
      c.api(
        'GET',
        '/memory/files',
        coreError('memory.busy', 'The memory folder is busy', 'Try again in a moment.'),
        409,
      );
      return <MemoryBrowser />;
    },

    // M6: one entry, edited, moved or removed in place.
    guide: (c) => browser(c, undefined, 'README.md'),
    longEntry: (c) => browser(c, { entries: 4, long: true }),
    byYou: (c) => browser(c, { entries: 4, byYou: true }),
    superseded: {
      render: (c) => browser(c, { entries: 3, old: 2 }),
      play: [{ do: 'click', target: 'button[aria-expanded]' }],
    },
    // M10: every state, then the "Needs a look" filter.
    states: (c) => browser(c, { entries: 8, states: true }),
    needsLook: {
      render: (c) => browser(c, { entries: 8, states: true }),
      play: [{ do: 'click', target: '.mem-look button' }],
    },
    rowMenu: { render: (c) => browser(c, { entries: 4 }), play: openMenu },
    editing: { render: (c) => browser(c, { entries: 4 }), play: startEdit },
    editingTooLong: {
      render: (c) => browser(c, { entries: 4, long: true }),
      play: [...startEdit, { do: 'type', target: EDIT_BOX, text: TOO_LONG }],
    },
    conflict: {
      render: (c) => {
        c.api('PATCH', '/memory/entries', clash(c, 'edit'), 409);
        return browser(c, { entries: 4 });
      },
      play: [
        ...startEdit,
        { do: 'type', target: EDIT_BOX, text: ' (my change)' },
        { do: 'press', key: 'Enter' },
      ],
    },
    removeClash: {
      render: (c) => {
        c.api('POST', '/memory/entries/delete', clash(c, 'delete'), 409);
        return browser(c, { entries: 4 });
      },
      play: [...openMenu, { do: 'click', target: '[role=menuitem]:has-text("Forget")', page: true }],
    },
    movePicker: { render: (c) => browser(c, { entries: 4 }), play: pickMove },
  },
});
