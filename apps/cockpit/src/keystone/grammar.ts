/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone's plain-language commands
 *  Ref      |  K2a · K2a §4 · K2 row (destructive confirms,
 *           |  ambiguous asks one question) · research/quick-search.md part 4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read "threads about drift in Research last week" or
 *           |  "open the terminal in nvx-gauges" as a plan: what it will
 *           |  do, in words, and the steps that do it. The bar shows the
 *           |  words as a preview and runs the steps on Enter.
 *  How      |  A grammar, not a model. The text is folded and the
 *           |  polite words dropped ("please", "can you"); the verb is
 *           |  found from its synonyms (open, go to, show, find, filter,
 *           |  switch, focus, hide), then the things it names are
 *           |  matched against what exists: notebooks and threads by
 *           |  Keystone's matcher, panes, places in Settings and the
 *           |  app, and time ("last week", "past 3 days", "older than
 *           |  a month"). Two names that match about as well become one
 *           |  question with the choices. A request that changes
 *           |  something becomes the existing command for it (the
 *           |  palette's own, with its Undo and checks), and a
 *           |  destructive one is marked so the bar asks again.
 *  Note     |  Read and navigate only, as K2 allows: nothing here acts
 *           |  on several things at once. `TODO(phase-5): K4 part 4`
 *           |  (typed commands from K3, a helper model's reading behind
 *           |  the same preview, never in a private notebook).
 * ------------------------------------------------------------------
 */

import { readTime, TIME_RE, type TimeRange } from '@nvx/contracts';
import type { SearchFilter } from '../lib/searchFilter';
import { type SettingsAt, settingsAt } from '../lib/settingsAt';
import { fold, match } from './match';
import type { Go } from './types';

/* ---- what a plan is -------------------------------------------------------------- */

export type PaneId =
  | 'terminal'
  | 'sidebar'
  | 'side-panel'
  | 'sources'
  | 'notes'
  | 'tree'
  | 'evidence'
  | 'task';
export type RegionId = 'rail' | 'main' | 'drawer' | 'status' | 'terminal';

export type Step =
  | { do: 'navigate'; go: Go }
  | {
      do: 'search';
      /** The words to look for (may be empty: everything that passes the filter). */
      query: string;
      filter: SearchFilter;
      /** What is being looked for, so the bar can narrow. */
      what: FindWhat;
    }
  | { do: 'pane'; pane: PaneId; show: boolean }
  | { do: 'focus'; region: RegionId }
  | { do: 'command'; id: string }
  | { do: 'world'; world: 'day' | 'night' | 'system' };

export type FindWhat =
  | 'threads'
  | 'messages'
  | 'notes'
  | 'sources'
  | 'runs'
  | 'approvals'
  | 'memory'
  | 'everything';

export interface Choice {
  label: string;
  /** "Notebook", "Thread". */
  kind: string;
  plan: Plan;
}

export interface Plan {
  /** What will happen, in words: the preview. */
  preview: string;
  /** A second line, when there is something to know first. */
  note?: string;
  steps: Step[];
  /** Takes something away: Enter asks again first. */
  destructive?: boolean;
  /** Ambiguous: one question, with its choices (each a plan). */
  question?: { prompt: string; choices: Choice[] };
}

/**
 * A plan that only looks through everything for the words typed ("where is Vice Beach on the GTA 6 map"): no kind,
 * notebook or time narrows it, so it adds nothing the rows under it do not already show. The bar then offers the
 * Answer row first and this plan under it (26 Nov). A structural test, not a phrase list.
 */
export function isBareFind(plan: Plan | null): boolean {
  if (!plan || plan.question || plan.steps.length !== 1) return false;
  const step = plan.steps[0];
  return (
    step?.do === 'search' &&
    step.what === 'everything' &&
    !!step.query &&
    Object.keys(step.filter).length === 0
  );
}

export interface Named {
  id: string;
  title: string;
}

export interface GrammarCtx {
  notebooks: readonly Named[];
  threads: readonly (Named & { notebookId?: string | null })[];
  /** The thread on screen, for "this thread". */
  thread?: Named | null;
  now?: Date;
}

/* ---- words ------------------------------------------------------------------------ */

const POLITE =
  /^(please |could you |can you |would you |i want to |i'd like to |id like to |i would like to |let me |help me |just )+/;
const TRAILING = /( please| for me| now| thanks| thank you)+$/;

const VERBS: readonly { verb: Verb; re: RegExp }[] = [
  { verb: 'switch', re: /^(switch( over)?( to)?|change( over)? to|swap to|move to|turn on)\b/ },
  { verb: 'focus', re: /^(focus( on)?|move focus to|put focus on|jump focus to)\b/ },
  { verb: 'hide', re: /^(hide|close|collapse|dismiss)\b/ },
  {
    verb: 'open',
    re: /^(open( up)?|go to|goto|take me to|jump to|navigate to|bring up|launch|visit|head to|back to)\b/,
  },
  { verb: 'show', re: /^(show( me)?|display|view|see|list|reveal|pull up|give me)\b/ },
  {
    verb: 'find',
    re: /^(find|search( for)?|look for|look up|where is|where are|where s|locate|filter( to)?|only show)\b/,
  },
  { verb: 'act', re: /^(archive|unarchive|delete|remove|trash|pin|unpin|export|stop everything|stop all)\b/ },
];
type Verb = 'open' | 'show' | 'find' | 'switch' | 'focus' | 'hide' | 'act';

const PANES: readonly { id: PaneId; re: RegExp; label: string }[] = [
  {
    id: 'terminal',
    re: /^(the )?(terminal|shell|console|command line)( panel| dock| tab)?$/,
    label: 'the terminal',
  },
  { id: 'sidebar', re: /^(the )?(sidebar|side bar|rail|left panel|thread list)$/, label: 'the sidebar' },
  { id: 'side-panel', re: /^(the )?(side panel|drawer|right panel|panel)$/, label: 'the side panel' },
  { id: 'sources', re: /^(the )?(sources|sources panel|sources tab)$/, label: 'Sources' },
  { id: 'notes', re: /^(the )?(notes|notes panel|notes tab)$/, label: 'Notes' },
  { id: 'tree', re: /^(the )?(branch tree|tree|branches)$/, label: 'the branch tree' },
  { id: 'evidence', re: /^(the )?(evidence|fact checks?|evidence panel)$/, label: 'Evidence' },
  { id: 'task', re: /^(the )?(task state|task|plan)$/, label: 'the task state' },
];

const REGIONS: readonly { id: RegionId; re: RegExp; label: string }[] = [
  { id: 'rail', re: /^(the )?(sidebar|side bar|rail|thread list)$/, label: 'the sidebar' },
  {
    id: 'main',
    re: /^(the )?(conversation|thread|chat|messages|main( pane)?|composer)$/,
    label: 'the conversation',
  },
  { id: 'drawer', re: /^(the )?(side panel|drawer|right panel|panel)$/, label: 'the side panel' },
  { id: 'status', re: /^(the )?(status bar|footer|bottom bar)$/, label: 'the status bar' },
  { id: 'terminal', re: /^(the )?(terminal|shell|console)$/, label: 'the terminal' },
];

interface Place {
  re: RegExp;
  label: string;
  go?: SettingsAt | Go;
  command?: string;
}

/** Places to open, by their words. Settings groups follow the registry's names. */
const PLACES: readonly Place[] = [
  { re: /^(home|start|new thread|a new thread)$/, label: 'a new thread', go: { to: '/' } },
  { re: /^(settings|preferences|prefs|options)$/, label: 'Settings', go: settingsAt('look') },
  { re: /^(look|appearance|themes?)( settings)?$/, label: 'Settings › Look', go: settingsAt('look') },
  {
    re: /^(reading( and writing)?|writing)( settings)?$/,
    label: 'Settings › Reading and writing',
    go: settingsAt('reading'),
  },
  {
    re: /^(models?|model settings|providers|api keys|keys)$/,
    label: 'Settings › Models',
    go: settingsAt('models', 'modelsList'),
  },
  {
    re: /^(knowledge|knowledge and memory)( settings)?$/,
    label: 'Settings › Knowledge and memory',
    go: settingsAt('knowledge'),
  },
  {
    re: /^(privacy|permissions|privacy and permissions)( settings)?$/,
    label: 'Settings › Privacy and permissions',
    go: settingsAt('privacy'),
  },
  {
    re: /^(extensions|plugins|mcp( servers)?)$/,
    label: 'Settings › Extensions and automations',
    go: settingsAt('extensions', 'plugins'),
  },
  {
    re: /^(accessibility|keyboard|shortcuts settings)$/,
    label: 'Settings › Accessibility and keyboard',
    go: settingsAt('accessibility'),
  },
  {
    re: /^(notifications?|notification settings)$/,
    label: 'Settings › Notifications',
    go: settingsAt('notifications'),
  },
  {
    re: /^(this computer|computer|storage|licence|license)$/,
    label: 'Settings › This computer',
    go: settingsAt('computer'),
  },
  { re: /^(health|services|status|diagnostics)$/, label: 'Health', go: settingsAt('health') },
  {
    re: /^(usage|spend|spending|costs?|plan limits|limits|billing)$/,
    label: 'Plan limits and spend',
    go: settingsAt('models', 'planLimits'),
  },
  { re: /^(logs?)$/, label: 'Logs', go: settingsAt('health', 'logs', { tab: 'logs' }) },
  { re: /^(traces?)$/, label: 'Runs and traces', go: settingsAt('health', 'traces', { tab: 'traces' }) },
  {
    re: /^(approvals?|approvals log|approval history)$/,
    label: 'Approvals',
    go: settingsAt('health', 'approvalsLog', { tab: 'approvals' }),
  },
  { re: /^(activity|runs|what is running|what s running)$/, label: 'Activity', command: 'activity' },
  { re: /^(flows?|flow editor)$/, label: 'Flows', go: { to: '/flows' } },
  {
    re: /^(automations?|schedules?|jobs)$/,
    label: 'Automations',
    go: settingsAt('extensions', 'automations'),
  },
  { re: /^(memory|memories)$/, label: 'Memory', go: settingsAt('knowledge', 'memory') },
  { re: /^(compute|gpus?|nodes|compute nodes)$/, label: 'Compute nodes', go: settingsAt('models', 'nodes') },
  {
    re: /^(recently deleted|trash|bin|deleted)$/,
    label: 'Recently deleted',
    go: settingsAt('computer', 'trash'),
  },
  { re: /^(saved permissions|grants)$/, label: 'Saved permissions', go: settingsAt('privacy', 'grants') },
  { re: /^(the )?(guide|help|manual|docs)$/, label: 'the guide', command: 'help' },
  {
    re: /^(notifications? centre|notification center|inbox)$/,
    label: 'Notifications',
    command: 'notifications',
  },
  { re: /^(keyboard )?shortcuts$/, label: 'Keyboard shortcuts', command: 'shortcuts' },
];

const THEMES: readonly { re: RegExp; world: 'day' | 'night' | 'system'; label: string }[] = [
  {
    re: /^(dark|night|dark mode|night mode|dark theme|night theme|the dark theme)$/,
    world: 'night',
    label: 'Night',
  },
  {
    re: /^(light|day|light mode|day mode|light theme|day theme|the light theme)$/,
    world: 'day',
    label: 'Day',
  },
  {
    re: /^(system|system theme|the system theme|match system|auto)$/,
    world: 'system',
    label: 'the system theme',
  },
];

/** What a find looks for, by its word. */
const FIND_WHAT: readonly { re: RegExp; what: FindWhat; label: string }[] = [
  { re: /^(threads?|conversations?|chats?)\b/, what: 'threads', label: 'threads' },
  { re: /^(messages?|answers?|replies)\b/, what: 'messages', label: 'messages' },
  { re: /^(notes?)\b/, what: 'notes', label: 'notes' },
  { re: /^(sources?|files?|documents?|docs|passages?)\b/, what: 'sources', label: 'sources' },
  { re: /^(runs?|tasks?)\b/, what: 'runs', label: 'runs' },
  { re: /^(approvals?)\b/, what: 'approvals', label: 'approvals' },
  { re: /^(memory|memories)\b/, what: 'memory', label: 'memory' },
];

/* ---- time (the reader lives in contracts, so Core's view match reads the same words) ---- */

export type Range = TimeRange;
export { readTime };

/* ---- names ---------------------------------------------------------------------------- */

interface Hit<T> {
  item: T;
  score: number;
}

const CLOSE = 0.08;
const ENOUGH = 0.6;

/** The best matches for a name: one clear winner, several close ones, or none. */
function lookUp<T extends Named>(name: string, list: readonly T[]): Hit<T>[] {
  const hits = list
    .map((item) => ({ item, score: match(name, { title: item.title }).score }))
    .filter((h) => h.score >= ENOUGH)
    .sort((a, b) => b.score - a.score);
  const best = hits[0];
  if (!best) return [];
  if (best.score === 1) return [best];
  return hits.filter((h) => best.score - h.score < CLOSE).slice(0, 4);
}

const quote = (s: string) => `“${s}”`;
const strip = (s: string) =>
  s
    .replace(/^(the|a|an|my|our) /, '')
    .replace(/ (notebook|thread|chat)$/, '')
    .trim();

/* ---- parsing ---------------------------------------------------------------------------- */

/** Fold, drop the polite words and the punctuation at the end. */
export function tidy(text: string): string {
  return fold(text).replace(POLITE, '').replace(TRAILING, '').trim();
}

function verbOf(text: string): { verb: Verb; rest: string } | null {
  for (const v of VERBS) {
    const m = v.re.exec(text);
    if (m) return { verb: v.verb, rest: text.slice(m[0].length).trim() };
  }
  return null;
}

const navigateNotebook = (n: Named): Step => ({
  do: 'navigate',
  go: { to: '/n/$notebookId', params: { notebookId: n.id } },
});
const navigateThread = (t: Named): Step => ({
  do: 'navigate',
  go: { to: '/t/$threadId', params: { threadId: t.id } },
});

/** "X in <notebook>": the notebook at the end, when one matches. */
function trailingNotebook(text: string, ctx: GrammarCtx): { rest: string; notebooks: Hit<Named>[] } | null {
  const m = /^(.*?)\s*\b(?:in|from|inside|within|for)\s+(?:the\s+)?(.+?)(?:\s+notebook)?$/.exec(text);
  if (!m?.[2]) return null;
  const hits = lookUp(m[2], ctx.notebooks);
  return hits.length ? { rest: (m[1] ?? '').trim(), notebooks: hits } : null;
}

function ask<T extends Named>(prompt: string, hits: Hit<T>[], kind: string, plan: (item: T) => Plan): Plan {
  return {
    preview: prompt,
    steps: [],
    question: { prompt, choices: hits.map((h) => ({ label: h.item.title, kind, plan: plan(h.item) })) },
  };
}

function findPlan(text: string, ctx: GrammarCtx, now: Date): Plan | null {
  let rest = text;
  let what: FindWhat = 'everything';
  let whatLabel = 'everything';
  for (const f of FIND_WHAT) {
    const m = f.re.exec(rest);
    if (m) {
      what = f.what;
      whatLabel = f.label;
      rest = rest.slice(m[0].length).trim();
      break;
    }
  }
  const time = readTime(rest, now);
  rest = time.rest;
  const inNb = trailingNotebook(rest, ctx);
  if (inNb) rest = inNb.rest;
  const about =
    /^(about|on|mentioning|containing|with|that mention|which mention|regarding|re|for|called|named|titled)\s+(.+)$/.exec(
      rest,
    );
  const topic = strip(about ? (about[2] ?? '') : rest);
  if (!topic && !time.range && !inNb && what === 'everything') return null;

  const build = (nb: Named | null): Plan => {
    const filter: SearchFilter = {
      ...(nb ? { notebook: nb.id } : {}),
      ...(time.range?.from ? { from: time.range.from } : {}),
      ...(time.range?.to ? { to: time.range.to } : {}),
    };
    const words = [
      `Find ${whatLabel}`,
      topic ? `about ${quote(topic)}` : '',
      nb ? `in ${nb.title}` : '',
      time.range?.words ?? '',
    ]
      .filter(Boolean)
      .join(' ');
    return { preview: words, steps: [{ do: 'search', query: topic, filter, what }] };
  };
  if (inNb && inNb.notebooks.length > 1)
    return ask('Which notebook?', inNb.notebooks, 'Notebook', (nb) => build(nb));
  return build(inNb?.notebooks[0]?.item ?? null);
}

function paneOf(text: string) {
  return PANES.find((p) => p.re.test(text));
}

function openPlan(text: string, verb: Verb, ctx: GrammarCtx): Plan | null {
  // "the terminal in nvx-gauges": a notebook, then the pane.
  const inNb = trailingNotebook(text, ctx);
  const target = inNb ? inNb.rest : text;
  const pane = paneOf(target);
  if (pane) {
    const show = verb !== 'hide';
    const paneStep: Step = { do: 'pane', pane: pane.id, show };
    const verbWord = show ? (verb === 'open' ? 'Open' : 'Show') : 'Hide';
    if (inNb) {
      const build = (nb: Named): Plan => ({
        preview: `Open ${nb.title}, then ${show ? 'show' : 'hide'} ${pane.label}`,
        steps: [navigateNotebook(nb), paneStep],
      });
      if (inNb.notebooks.length > 1) return ask('Which notebook?', inNb.notebooks, 'Notebook', build);
      return build((inNb.notebooks[0] as Hit<Named>).item);
    }
    return { preview: `${verbWord} ${pane.label}`, steps: [paneStep] };
  }
  if (verb === 'hide') return null;

  const place = PLACES.find((p) => p.re.test(strip(text)) || p.re.test(text));
  if (place)
    return {
      preview: `Open ${place.label}`,
      steps: place.command
        ? [{ do: 'command', id: place.command }]
        : [{ do: 'navigate', go: place.go as Go }],
    };

  // A find in disguise: "show threads about drift", "show runs from yesterday".
  if (FIND_WHAT.some((f) => f.re.test(text)) || TIME_RE.test(text))
    return findPlan(text, ctx, ctx.now ?? new Date());

  // A notebook or a thread by name.
  const name = strip(text);
  if (!name) return null;
  const nbHits = lookUp(name, ctx.notebooks);
  const thHits = /\bnotebook$/.test(text) ? [] : lookUp(name, ctx.threads);
  const all = [
    ...nbHits.map((h) => ({ ...h, kind: 'Notebook' as const })),
    ...thHits.map((h) => ({ ...h, kind: 'Thread' as const })),
  ].sort((a, b) => b.score - a.score);
  const best = all[0];
  if (!best) return null;
  const close = all.filter((h) => best.score - h.score < CLOSE && (best.score < 1 || h.score === 1));
  const planOf = (h: (typeof all)[number]): Plan =>
    h.kind === 'Notebook'
      ? { preview: `Open the notebook ${h.item.title}`, steps: [navigateNotebook(h.item)] }
      : { preview: `Open the thread ${h.item.title}`, steps: [navigateThread(h.item)] };
  if (close.length > 1)
    return {
      preview: `Which ${quote(name)} do you mean?`,
      steps: [],
      question: {
        prompt: `Which ${quote(name)} do you mean?`,
        choices: close.slice(0, 4).map((h) => ({ label: h.item.title, kind: h.kind, plan: planOf(h) })),
      },
    };
  return planOf(best);
}

function switchPlan(text: string, ctx: GrammarCtx): Plan | null {
  const t = strip(text.replace(/^(the )?(theme|world) to /, ''));
  const theme = THEMES.find((x) => x.re.test(t) || x.re.test(text));
  if (theme) return { preview: `Switch to ${theme.label}`, steps: [{ do: 'world', world: theme.world }] };
  if (/^(focus|zen)( mode)?$/.test(t))
    return { preview: 'Turn on focus mode', steps: [{ do: 'command', id: 'focus' }] };
  // "switch notebook to Research", "switch to Research".
  const name = t.replace(/^(notebooks?|view) to /, '');
  const view = PLACES.find((p) => p.re.test(name));
  if (view)
    return {
      preview: `Open ${view.label}`,
      steps: view.command ? [{ do: 'command', id: view.command }] : [{ do: 'navigate', go: view.go as Go }],
    };
  const hits = lookUp(name, ctx.notebooks);
  if (hits.length > 1)
    return ask('Which notebook?', hits, 'Notebook', (nb) => ({
      preview: `Switch to the notebook ${nb.title}`,
      steps: [navigateNotebook(nb)],
    }));
  const nb = hits[0]?.item;
  return nb ? { preview: `Switch to the notebook ${nb.title}`, steps: [navigateNotebook(nb)] } : null;
}

function focusPlan(text: string): Plan | null {
  const t = strip(text);
  if (/^(mode)$/.test(t) || /^focus mode$/.test(text)) return null;
  const region = REGIONS.find((r) => r.re.test(t) || r.re.test(text));
  if (!region) return null;
  return { preview: `Move focus to ${region.label}`, steps: [{ do: 'focus', region: region.id }] };
}

const ACT: readonly { re: RegExp; id: string; label: string; destructive?: boolean }[] = [
  { re: /^archive\b/, id: 'archive', label: 'Archive', destructive: true },
  { re: /^(delete|remove|trash)\b/, id: 'delete', label: 'Delete', destructive: true },
  { re: /^unpin\b/, id: 'pin', label: 'Unpin' },
  { re: /^pin\b/, id: 'pin', label: 'Pin' },
  { re: /^export\b/, id: 'export', label: 'Export' },
];

function actPlan(text: string, ctx: GrammarCtx): Plan | null {
  if (/^stop (everything|all)/.test(text))
    return {
      preview: 'Stop everything that is running',
      note: 'Shows what will stop first.',
      steps: [{ do: 'command', id: 'stop-everything' }],
    };
  const act = ACT.find((a) => a.re.test(text));
  if (!act) return null;
  const object = text.replace(act.re, '').trim();
  const thisThread = /^(this|it|this thread|the thread|this chat|this conversation|current thread)?$/.test(
    object,
  );
  if (thisThread) {
    if (!ctx.thread)
      return {
        preview: `${act.label} this thread`,
        note: 'Open a thread first: there is none on screen.',
        steps: [],
      };
    return {
      preview: `${act.label} the thread ${ctx.thread.title}`,
      steps: [{ do: 'command', id: act.id }],
      ...(act.destructive ? { destructive: true } : {}),
    };
  }
  // Several at once is K3's (typed commands with an undo for the set): find them instead.
  const find = findPlan(object, ctx, ctx.now ?? new Date());
  if (!find || find.question) return find;
  return {
    ...find,
    note: `${act.label} them from the sidebar's selection: Keystone does not change several at once yet.`,
  };
}

/**
 * Read a request as a plan, or null when it is not one (then the bar is a plain search).
 * Only text that starts with a verb, or names what to find ("threads about drift"), is a request.
 */
let viewWords: ((text: string) => boolean) | null = null;
/** The bar says which words name a view Core can draw (viewMatch.ts); the grammar then leaves them alone. */
export const setViewWords = (fn: ((text: string) => boolean) | null): void => {
  viewWords = fn;
};

export function parse(input: string, ctx: GrammarCtx): Plan | null {
  const text = tidy(input);
  if (!text || text.length < 3) return null;
  // DI3c: words that name one of Ancile's own views are drawn from Core's data, not read as a find.
  if (viewWords?.(input)) return null;
  const now = ctx.now ?? new Date();
  // "dark mode", "night mode": a switch without its verb.
  const bare = text.replace(/^go /, '');
  const theme = THEMES.find((x) => x.re.test(bare) && (/mode|theme/.test(bare) || text.startsWith('go ')));
  if (theme) return { preview: `Switch to ${theme.label}`, steps: [{ do: 'world', world: theme.world }] };
  if (/^((turn on|enter|start|leave|exit|turn off) )?(focus|zen) mode$/.test(text))
    return {
      preview: /^(leave|exit|turn off)/.test(text) ? 'Leave focus mode' : 'Turn on focus mode',
      steps: [{ do: 'command', id: 'focus' }],
    };
  // "threads about drift…", "notes from yesterday": a find without its verb.
  const lead = FIND_WHAT.find((f) => f.re.test(text));
  if (
    lead &&
    /\b(about|on|mentioning|containing|in|from|since|older|today|yesterday|last|past|this)\b/.test(text)
  )
    return findPlan(text, ctx, now);
  const v = verbOf(text);
  if (!v) return null;
  if (!v.rest && v.verb !== 'act') return null;
  switch (v.verb) {
    case 'find':
      return findPlan(v.rest, ctx, now);
    case 'switch':
      return switchPlan(v.rest, ctx);
    case 'focus':
      return focusPlan(v.rest);
    case 'act':
      return actPlan(text, ctx);
    default:
      return openPlan(v.rest, v.verb, ctx);
  }
}
