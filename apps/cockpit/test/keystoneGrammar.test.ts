/**
 * K2a: Keystone's plain-language commands. A grammar with synonyms and the
 * names that exist reads each request as a plan: a preview in words and the
 * steps that do it. Destructive ones are marked so the bar asks again; an
 * ambiguous one asks one question. Nothing here calls a model.
 */
import { describe, expect, it } from 'vitest';
import { type GrammarCtx, isBareFind, type Plan, parse, readTime, tidy } from '../src/keystone/grammar';

// Saturday 7 November 2026, mid-morning, local time.
const NOW = new Date(2026, 10, 7, 10, 30);
const ctx: GrammarCtx = {
  now: NOW,
  notebooks: [
    { id: 'nb_research', title: 'Research' },
    { id: 'nb_archive', title: 'Research archive' },
    { id: 'nb_gauges', title: 'nvx-gauges' },
    { id: 'nb_garden', title: 'Garden' },
  ],
  threads: [
    { id: 'thr_tide', title: 'Tide tables', notebookId: 'nb_garden' },
    { id: 'thr_kite', title: 'Kite plans', notebookId: null },
    { id: 'thr_drift', title: 'Drift study', notebookId: 'nb_research' },
    { id: 'thr_garden', title: 'Garden', notebookId: null },
  ],
  thread: { id: 'thr_tide', title: 'Tide tables' },
};

const p = (text: string, c: GrammarCtx = ctx) => parse(text, c) as Plan;

/** Each phrasing, the preview it shows, and the steps it runs. */
const PHRASINGS: [string, string, unknown[]][] = [
  [
    'threads about drift in Research last week',
    'Find threads about “drift” in Research from last week',
    [
      {
        do: 'search',
        query: 'drift',
        what: 'threads',
        filter: { notebook: 'nb_research', from: '2026-10-26', to: '2026-11-01' },
      },
    ],
  ],
  [
    'open the terminal in nvx-gauges',
    'Open nvx-gauges, then show the terminal',
    [
      { do: 'navigate', go: { to: '/n/$notebookId', params: { notebookId: 'nb_gauges' } } },
      { do: 'pane', pane: 'terminal', show: true },
    ],
  ],
  [
    'find messages about tolerance',
    'Find messages about “tolerance”',
    [{ do: 'search', query: 'tolerance', what: 'messages', filter: {} }],
  ],
  [
    'search for notes from yesterday',
    'Find notes from yesterday',
    [{ do: 'search', query: '', what: 'notes', filter: { from: '2026-11-06', to: '2026-11-06' } }],
  ],
  [
    'show me runs from today',
    'Find runs from today',
    [{ do: 'search', query: '', what: 'runs', filter: { from: '2026-11-07' } }],
  ],
  [
    'look for threads older than a month',
    'Find threads older than a month',
    [{ do: 'search', query: '', what: 'threads', filter: { to: '2026-10-08' } }],
  ],
  [
    'chats about kites in the past 3 days',
    'Find threads about “kites” from the past 3 days',
    [{ do: 'search', query: 'kites', what: 'threads', filter: { from: '2026-11-04' } }],
  ],
  [
    'go to settings',
    'Open Settings',
    [{ do: 'navigate', go: { to: '/settings/$group', params: { group: 'look' }, hash: '' } }],
  ],
  [
    'take me to privacy settings',
    'Open Settings › Privacy and permissions',
    [{ do: 'navigate', go: { to: '/settings/$group', params: { group: 'privacy' }, hash: '' } }],
  ],
  [
    'open usage',
    'Open Plan limits and spend',
    [{ do: 'navigate', go: { to: '/settings/$group', params: { group: 'models' }, hash: 'planLimits' } }],
  ],
  [
    'show the logs',
    'Open Logs',
    [
      {
        do: 'navigate',
        go: { to: '/settings/$group', params: { group: 'health' }, hash: 'logs', search: { tab: 'logs' } },
      },
    ],
  ],
  ['open flows', 'Open Flows', [{ do: 'navigate', go: { to: '/flows' } }]],
  ['show activity', 'Open Activity', [{ do: 'command', id: 'activity' }]],
  ['open the guide', 'Open the guide', [{ do: 'command', id: 'help' }]],
  ['show the terminal', 'Show the terminal', [{ do: 'pane', pane: 'terminal', show: true }]],
  ['hide the sidebar', 'Hide the sidebar', [{ do: 'pane', pane: 'sidebar', show: false }]],
  ['open the branch tree', 'Open the branch tree', [{ do: 'pane', pane: 'tree', show: true }]],
  ['show sources', 'Show Sources', [{ do: 'pane', pane: 'sources', show: true }]],
  ['focus the side panel', 'Move focus to the side panel', [{ do: 'focus', region: 'drawer' }]],
  ['focus on the terminal', 'Move focus to the terminal', [{ do: 'focus', region: 'terminal' }]],
  ['switch to dark mode', 'Switch to Night', [{ do: 'world', world: 'night' }]],
  ['night mode', 'Switch to Night', [{ do: 'world', world: 'night' }]],
  ['go light', 'Switch to Day', [{ do: 'world', world: 'day' }]],
  [
    'switch notebook to nvx-gauges',
    'Switch to the notebook nvx-gauges',
    [{ do: 'navigate', go: { to: '/n/$notebookId', params: { notebookId: 'nb_gauges' } } }],
  ],
  ['turn on focus mode', 'Turn on focus mode', [{ do: 'command', id: 'focus' }]],
  [
    'open kite plans',
    'Open the thread Kite plans',
    [{ do: 'navigate', go: { to: '/t/$threadId', params: { threadId: 'thr_kite' } } }],
  ],
  [
    'please open the nvx gauges notebook',
    'Open the notebook nvx-gauges',
    [{ do: 'navigate', go: { to: '/n/$notebookId', params: { notebookId: 'nb_gauges' } } }],
  ],
  [
    'can you show me the tide tables thread',
    'Open the thread Tide tables',
    [{ do: 'navigate', go: { to: '/t/$threadId', params: { threadId: 'thr_tide' } } }],
  ],
  [
    'open recently deleted',
    'Open Recently deleted',
    [{ do: 'navigate', go: { to: '/settings/$group', params: { group: 'computer' }, hash: 'trash' } }],
  ],
  ['pin this thread', 'Pin the thread Tide tables', [{ do: 'command', id: 'pin' }]],
  ['stop everything', 'Stop everything that is running', [{ do: 'command', id: 'stop-everything' }]],
];

describe('the grammar reads at least 20 phrasings', () => {
  it('has them', () => {
    expect(PHRASINGS.length).toBeGreaterThanOrEqual(20);
  });
  it.each(PHRASINGS)('“%s”', (text, preview, steps) => {
    const plan = p(text);
    expect(plan, text).not.toBeNull();
    expect(plan.preview).toBe(preview);
    expect(plan.steps).toEqual(steps);
    expect(plan.question).toBeUndefined();
  });
});

describe('what is not a request', () => {
  it.each([
    'drift',
    'tide tables',
    'research',
    'nt',
    '200k tokens on sonnet',
    'why did this answer cost money?',
    'open',
  ])('“%s” is a plain search', (text) => {
    expect(parse(text, ctx)).toBeNull();
  });

  it('drops the polite words', () => {
    expect(tidy('Please could you open the guide, thanks!')).toBe('open the guide');
  });
});

describe('changing things', () => {
  it('a destructive request is marked, so the bar asks for a second Enter', () => {
    const del = p('delete this thread');
    expect(del).toMatchObject({
      preview: 'Delete the thread Tide tables',
      destructive: true,
      steps: [{ do: 'command', id: 'delete' }],
    });
    expect(p('archive it')).toMatchObject({ destructive: true, steps: [{ do: 'command', id: 'archive' }] });
    expect(p('pin this thread').destructive).toBeUndefined();
  });

  it('says so when there is no thread to act on', () => {
    const plan = p('archive this thread', { ...ctx, thread: null });
    expect(plan.steps).toEqual([]);
    expect(plan.note).toMatch(/Open a thread first/);
  });

  it('never acts on several at once: it finds them and says how to do the rest', () => {
    const plan = p('archive threads older than a month in Research');
    expect(plan.steps).toEqual([
      { do: 'search', query: '', what: 'threads', filter: { notebook: 'nb_research', to: '2026-10-08' } },
    ]);
    expect(plan.destructive).toBeUndefined();
    expect(plan.note).toMatch(/does not change several at once/);
  });
});

describe('one question when a request is ambiguous', () => {
  it('asks which notebook when two match about as well', () => {
    const plan = p('threads about drift in research a');
    expect(plan.question).toBeUndefined(); // "Research archive" alone matches "research a"
    const asked = p('switch to research', {
      ...ctx,
      notebooks: [
        { id: 'a', title: 'Research one' },
        { id: 'b', title: 'Research two' },
      ],
    });
    expect(asked.question?.prompt).toBe('Which notebook?');
    expect(asked.question?.choices.map((c) => c.label)).toEqual(['Research one', 'Research two']);
    expect(asked.question?.choices[1]?.plan.steps).toEqual([
      { do: 'navigate', go: { to: '/n/$notebookId', params: { notebookId: 'b' } } },
    ]);
    expect(asked.steps).toEqual([]);
  });

  it('asks between a notebook and a thread with the same name, and offers both', () => {
    const plan = p('open garden');
    expect(plan.question?.prompt).toBe('Which “garden” do you mean?');
    expect(plan.question?.choices.map((c) => [c.label, c.kind])).toEqual([
      ['Garden', 'Notebook'],
      ['Garden', 'Thread'],
    ]);
  });

  it('an exact name wins outright over a close one', () => {
    expect(p('open research').preview).toBe('Open the notebook Research');
  });
});

describe('time words', () => {
  it.each([
    ['today', { from: '2026-11-07' }],
    ['yesterday', { from: '2026-11-06', to: '2026-11-06' }],
    ['this week', { from: '2026-11-02' }],
    ['last week', { from: '2026-10-26', to: '2026-11-01' }],
    ['this month', { from: '2026-11-01' }],
    ['last month', { from: '2026-10-01', to: '2026-10-31' }],
    ['past 2 weeks', { from: '2026-10-24' }],
    ['older than 3 days', { to: '2026-11-04' }],
    ['since monday', { from: '2026-11-02' }],
  ])('%s', (words, range) => {
    const r = readTime(`notes ${words}`, NOW).range;
    expect(r).toMatchObject(range);
  });
});

describe('a bare find (26 Nov: "where is Vice Beach on the GTA 6 map" hid the Answer row)', () => {
  it('is a search of everything for the typed words, with nothing narrowing it', () => {
    expect(isBareFind(p('where is Vice Beach on the GTA 6 map'))).toBe(true);
    expect(isBareFind(p('find the drift report'))).toBe(true);
  });
  it('is not one when a kind, a notebook or a time narrows it, or when it is not a search', () => {
    expect(isBareFind(p('find threads about drift'))).toBe(false);
    expect(isBareFind(p('find notes from last week'))).toBe(false);
    expect(isBareFind(p('find drift in Research'))).toBe(false);
    expect(isBareFind(p('open settings'))).toBe(false);
    expect(isBareFind(null)).toBe(false);
  });
});
