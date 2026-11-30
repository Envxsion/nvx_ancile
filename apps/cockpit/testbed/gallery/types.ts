/**
 * ------------------------------------------------------------------
 *  Title    |  Story types
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  The shape of a story file: one default export from
 *           |  defineStories(), beside the component it shows.
 *  How      |  A story names a component and gives each of the ten
 *           |  standard states a render function, or `na` with a
 *           |  reason. Own states are any further key. render(ctx)
 *           |  runs once per show, after the stores are reset, so it
 *           |  may seed stores, the query cache and the fake Core.
 *  Note     |  `play` steps use CSS selectors inside the cell, so the
 *           |  Playwright runner (real input) and the Play button
 *           |  (people) run the same list.
 * ------------------------------------------------------------------
 */

import type { DesignContract } from '@nvx/contracts/design-contract';
import type { ReactNode } from 'react';
import type { Anchor, DataSet, StandardState } from './dims';

/** The words a state is drawn with. `hard` returns the strings that break layouts. */
export interface Strings {
  /** A thread, source or note title. */
  title: string;
  /** A person or notebook name. */
  person: string;
  /** A model's name (hard: one unbroken word). */
  model: string;
  /** A hyphenated id or slug. */
  slug: string;
  sentence: string;
  paragraph: string;
  /** A token with no place to break. */
  unbroken: string;
  /** A German-style compound word. */
  german: string;
  url: string;
  path: string;
  command: string;
  /** The widest and narrowest glyph runs. */
  wide: string;
  narrow: string;
  /** Letters stacked with combining marks. */
  marks: string;
  /** A few words, for a button or chip label. */
  label: string;
}

export interface Numbers {
  count: number;
  big: string;
  money: string;
  percent: string;
  ms: number;
  bytes: number;
}

/** What render(ctx) is given. */
export interface StoryCtx {
  data: DataSet;
  hard: boolean;
  str: Strings;
  num: Numbers;
  /** `n` items, or a count for each data set (1, 12 and 200 are the usual hard sizes). */
  list: <T>(n: number | { normal: number; hard: number }, make: (i: number) => T) => T[];
  /** Answer a call to Core: `GET`, `/threads/thr_1` (a `*` stands for one path segment). */
  api: (method: string, path: string, reply: unknown | ((body: unknown) => unknown), status?: number) => void;
  /** Put data in the query cache under a key the hooks use. */
  query: (key: readonly unknown[], data: unknown, opts?: { stale?: boolean }) => void;
  /** An ISO time this many milliseconds before the gallery's fixed now. */
  ago: (ms: number) => string;
}

export type Step =
  | { do: 'click'; target: string; button?: 'left' | 'right'; page?: boolean }
  | { do: 'dblclick' | 'hover' | 'focus'; target: string; page?: boolean }
  /** Press the pointer down on the target and keep it down (the :active look); the next show lets go. */
  | { do: 'hold'; target: string; page?: boolean }
  | { do: 'type'; target: string; text: string; page?: boolean }
  | { do: 'press'; key: string; target?: string; page?: boolean }
  | { do: 'wait'; ms: number };

export interface StageOptions {
  /** The component sits in a box this wide at the anchor (default 320). */
  width?: number;
  /** It fills the window's width instead (a status bar, a toast region). */
  fill?: boolean;
  /** Anchors to try (default all five): a menu must stay on screen at every edge. */
  at?: readonly Anchor[];
}

export interface StateDef {
  render: (ctx: StoryCtx) => ReactNode;
  /** Steps run after the first paint, with real input (Playwright) or the Play button. */
  play?: Step[];
  /** Layered or window-wide: drawn in the whole window, not a tile. */
  stage?: StageOptions | true;
  /** The state's own container breakpoints, in px: tiles at bp-1 and bp are added. */
  breakpoints?: number[];
  /** The route the memory router starts at, when the component reads it. */
  route?: string;
  /** Fault stories only: the rules this state must be reported under (none: it must be clean). */
  expect?: { rules?: string[]; optedOut?: boolean };
}

export interface NotApplicable {
  na: string;
}

export type StateEntry = StateDef | NotApplicable | ((ctx: StoryCtx) => ReactNode);

export interface StoryMeta {
  /** Depth layer, 0 to 6 (DX1). */
  layer?: number;
  /** read, write, inspect or monitor. */
  intent?: 'read' | 'write' | 'inspect' | 'monitor';
  attention?: 'none' | 'low' | 'medium' | 'high';
  /**
   * The state that is this story's loaded state (DX5). The `shift` check draws `loading` and this state at one
   * width and reports a height that jumps; without it a state named loaded, ready, rest or default stands in.
   */
  loaded?: string;
  /**
   * The component lives in a pane (the composer, a message, an approval card, a side pane). The neighbours pass
   * (DX5) draws it in a real screen, between two other panes, at each pane size class.
   */
  pane?: boolean;
  signals?: { emits?: string[]; consumes?: string[] };
  /**
   * Further variants to run every state of this story in, both worlds (DX3): `performance` and `beautiful` set
   * `data-fid`; `reduced-transparency` is Beautiful with the setting on, so "air" becomes solid.
   */
  variants?: readonly (
    | 'performance'
    | 'beautiful'
    | 'reduced-transparency'
    | 'vision-red-green'
    | 'vision-blue-yellow'
    | 'readable'
  )[];
}

export type StatesOf = { [K in StandardState]: StateEntry } & Record<string, StateEntry>;

export interface StoryDef {
  /** `dir.kebab-name`, unique: thread.composer, shell.status-bar. */
  id: string;
  title: string;
  /** The smallest tile it promises to work in: [width, height]. */
  minTile: readonly [number, number];
  /** `finished` when every state is present or `na`, no baseline entry remains and every check passes. */
  maturity: 'draft' | 'finished';
  meta?: StoryMeta;
  /**
   * What the component declares about itself (UR3). The gallery draws every state the contract names, at its
   * widths, in its worlds; a declared state this story does not draw is a failing test (contracts.ts).
   */
  contract?: DesignContract;
  states: StatesOf;
}

/** A story as the gallery holds it: states normalised, the sentinel attached. */
export interface Story extends Omit<StoryDef, 'states'> {
  states: Record<string, StateDef | NotApplicable>;
  /** Where the file lives, for messages. */
  source: string;
}

export const isNa = (s: StateDef | NotApplicable): s is NotApplicable => 'na' in s;
