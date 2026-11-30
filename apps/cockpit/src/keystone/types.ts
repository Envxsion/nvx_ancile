/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the shapes every part shares
 *  Ref      |  K2a §2 and §5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One result shape for every source (a thread, a passage,
 *           |  a setting, a tool's answer), the sections they are
 *           |  drawn in, the prefixes, and what a provider is.
 *  How      |  Plain types. A result says where it goes (`go`) or
 *           |  what it runs (`run`); the bar does the rest, so a
 *           |  provider never navigates or changes anything itself.
 *  Note     |  `key` is cmdk's value and keeps the "kind id …" form
 *           |  the action panel and prefetch read (actions.ts
 *           |  targetOf, lib/prefetch.ts paletteTarget).
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import type { IconName } from '../ui/Icon';

/** The prefix a person typed, as a scope. `all` is none. */
export type Scope =
  | 'all'
  | 'commands'
  | 'agents'
  | 'models'
  | 'notebooks'
  | 'tags'
  | 'settings'
  | 'ask'
  | 'web'
  | 'cost'
  | 'files';

/** Where a result is drawn, in this order after Top matches. */
export const SECTIONS = [
  'answer',
  'now',
  'recent',
  'messages',
  'threads',
  'notebooks',
  'commands',
  'models',
  'engines',
  'sources',
  'notes',
  'memory',
  'runs',
  'flows',
  'automations',
  'approvals',
  'activity',
  'terminal',
  'tags',
  'bookmarks',
  'usage',
  'settings',
  'guide',
  'web',
] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, string> = {
  answer: 'Answer',
  now: 'Now',
  recent: 'Recent',
  messages: 'In messages',
  threads: 'Threads',
  notebooks: 'Notebooks',
  commands: 'Commands',
  models: 'Models',
  engines: 'Engines',
  sources: 'Sources and passages',
  notes: 'Notes',
  memory: 'Memory',
  runs: 'Runs',
  flows: 'Flows',
  automations: 'Automations',
  approvals: 'Approvals',
  activity: 'Activity',
  terminal: 'Terminal commands',
  tags: 'Tags',
  bookmarks: 'Bookmarks',
  usage: 'Cost and usage',
  settings: 'Settings',
  guide: 'Guide',
  web: 'Web',
};

/** A place in the app, as TanStack Router takes it. */
export interface Go {
  to: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
  hash?: string;
}

/** One result row. */
export interface KItem {
  /** cmdk's value, unique in the list: "thread thr_1", "memory people.md#3", "tool calc". */
  key: string;
  section: Section;
  title: string;
  /** A second line: a passage with «marks», a quote. */
  snippet?: string;
  /** A few quiet words at the end: where it lives, its state. */
  meta?: string;
  icon: IconName;
  /** A notebook's colour swatch instead of an icon. */
  hue?: string;
  /** More words it answers to, weighed below the title. */
  words?: string;
  /** The notebook it belongs to, for the boost when you are in that notebook. */
  notebookId?: string | null;
  /** When it last changed (ISO), for a small recency lift. */
  at?: string | null;
  /** The learned-counts key: "thread:thr_1". Absent: not learned. */
  learn?: string;
  /** Where Enter goes. */
  go?: Go;
  /** What Enter runs, when it is not a place. */
  run?: () => unknown;
  /** Shown but not offered, with why. */
  disabled?: string;
  /** Takes something away: Enter asks again first. */
  destructive?: boolean;
  /** The keymap binding whose keys are shown at the end. */
  binding?: string;
  /** The palette stays open after it runs (a setting changed in place, a copy). */
  stays?: boolean;
  /** Its match is already decided (a tool's answer, a grammar preview): never filtered again. */
  fixed?: boolean;
  /** Already ranked by its provider (Core's message search): its order is kept. */
  score?: number;
  /** A setting's value in words ("On", "Night"), drawn beside the label. */
  state?: string;
  /** What is chosen now (the model in use). */
  current?: boolean;
  /** Listed, and Enter still works, but it may not answer now (a model that needs a key). */
  unavailable?: boolean;
  /** Rows of one thread in a row: the title is said once (message hits). */
  group?: string;
  /** Drawn at the end of the row (a model's badge and warm mark). */
  trail?: ReactNode;
}

/** What every provider is given. */
export interface ProviderCtx {
  /** The prefix in force. */
  scope: Scope;
  /** Message search's filters, as a query string to append ("&notebook=nb_1"). */
  messageFilter?: string;
  /** The notebook in view (the route's, or the open thread's). */
  notebookId: string | null;
  /** The notebook in view is private: nothing typed may leave this computer for it. */
  privateNotebook: boolean;
  /** Sample data: nothing real to ask Core about. */
  demo: boolean;
  /** Notebooks known now (id and title), for providers that look in several. */
  notebooks: readonly { id: string; title: string; private?: boolean }[];
}

/** A source of results. */
export interface Provider {
  id: string;
  /** Words for the "took too long" line: "Messages". */
  label: string;
  section: Section;
  /** The scopes it answers in. `all` means the plain box. */
  scopes: readonly Scope[];
  /** Milliseconds it is given. Past this its answer is dropped for this query. */
  deadlineMs: number;
  /** Most rows it may add. */
  budget: number;
  /** Fewest characters before it is asked (default 2). */
  minChars?: number;
  /** Scopes where it is asked with nothing typed at all (it lists everything there). */
  listsIn?: readonly Scope[];
  /** Milliseconds typing must rest before it is asked (a search Core runs); 0 asks at once. */
  quietMs?: number;
  /** Asks Core: off while Core is away (the bar says so once). */
  core?: boolean;
  search: (query: string, ctx: ProviderCtx) => Promise<KItem[]> | KItem[];
}
