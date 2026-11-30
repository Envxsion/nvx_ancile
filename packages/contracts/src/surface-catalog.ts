/**
 * ------------------------------------------------------------------
 *  Title    |  The surface catalogue: kinds, limits, guides, examples
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2.1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what a model needs to ask well in one place with
 *           |  the shapes it asks in, so the guide it reads, the schema
 *           |  Core checks and the example that proves both cannot
 *           |  drift apart.
 *  How      |  Each kind has a `use` line (the tool's description lists
 *           |  one line a kind), a guide (its fields, limits and when it
 *           |  is refused) and one example that passes the checker.
 *           |  The guide is pulled by the tool (a call with a `kind` and
 *           |  no `spec`), never sent in every request. The data kinds'
 *           |  guides list the views they can draw. Tests
 *           |  fail when an example does not pass the checker, when a
 *           |  field of a schema is missing from its guide, or when a
 *           |  guide is over 350 tokens.
 *  Note     |  Token counts here are estimates by characters.
 * ------------------------------------------------------------------
 */

import { STOCKS, STOCKS_PRICES, WEATHER, WEATHER_HOURS } from './lookup-views';
import { PREVIEW_LAYOUTS, SURFACE_KINDS, SURFACE_LIMITS, type SurfaceKind } from './surface';
import { CANVAS_INFO } from './surface-kinds/canvas';
import { CHANGES_INFO } from './surface-kinds/changes';
import { COMPOSE_INFO, COMPOSE_USE_DEFAULT } from './surface-kinds/compose';
import { MEMORY_INFO } from './surface-kinds/memory';
import { PLAN_INFO } from './surface-kinds/plan';
import { SCHEDULE_INFO } from './surface-kinds/schedule';
import { CHART_MARKS, VIEW_FINDINGS, VIEW_LIMITS } from './surface-view';
import { surfaceViews, viewGuideLines, viewShape } from './surface-views';

/** Characters to a token for the mix of prose and JSON a guide holds (an estimate, not a measurement). */
export const SURFACE_CHARS_PER_TOKEN = 3.6;
export const estimateTokens = (s: string): number => Math.ceil(s.length / SURFACE_CHARS_PER_TOKEN);
/** The most a guide may cost. */
export const SURFACE_GUIDE_MAX_TOKENS = 350;

export interface SurfaceKindInfo {
  /** Drawn and checked today. The data kinds wait for views (Part B). */
  available: boolean;
  /** One line for the tool's description. */
  use: string;
  /** The guide: fields, limits and when the kind is refused. */
  guide: string;
  /** One whole call that passes the checker. */
  example?: { kind: string; spec: Record<string, unknown> };
  /** DI3f: what the tool tells the model once the surface is drawn (a kind that only proposes says so). */
  after?: string;
}

const L = SURFACE_LIMITS;

/** PX4: Core writes the headline under a data surface from the data; a model that cannot see the numbers must not apologise for it. */
const HEADLINE =
  'Core writes the headline from the data under it, so never say you cannot see the numbers: add one line on what it shows, or nothing.';
/** What the tool tells the model once a data surface is drawn. */
const DATA_AFTER =
  'Drawn. Core wrote the headline from the data under it, so do not say you cannot see the numbers: at most one line on what it shows.';

export const SURFACE_CATALOG: Record<SurfaceKind, SurfaceKindInfo> = {
  choices: {
    available: true,
    use: 'choices {ask, options [{id, label, note?}], pick one|many, default?, wait?}: the person must pick',
    guide: [
      'choices: the person must pick; options read better seen than described.',
      `Fields: ask (up to ${L.ask}), options (${L.optionsMin} to ${L.optionsMax}: id, label up to ${L.optionLabel}, note up to ${L.note}, preview), pick ("one" or "many"), default (an option id; needed with wait), other (true allows free text), wait (true pauses until they answer), irreversible (true if it cannot be undone), critical (true for a decision that matters and their words do not settle; needs assumption, up to ${L.assumption}: what is unclear or assumed), tune (one slider: label, min, max, step, value, unit).`,
      `preview, one key: motion (an Aperture intent, "fade" or "none") and ms; swatch (token names or hex colours); type {font, size}; layout (${PREVIEW_LAYOUTS.join(', ')}); text (up to ${L.previewText}); diagram or image (an id Ancile holds).`,
      'On Auto it waits only for taste (previews), irreversible or critical; a minor ambiguity is not critical.',
      'Refused: a yes or no question (decide, and say what you assumed), two options with one label, wait with no default.',
    ].join('\n'),
    example: {
      kind: 'choices',
      spec: {
        ask: 'Which motion for the drawer?',
        options: [
          { id: 'slide', label: 'Slide in', preview: { motion: 'arrive', ms: 240 } },
          { id: 'fade', label: 'Fade', preview: { motion: 'fade', ms: 120 } },
        ],
        default: 'slide',
        wait: true,
      },
    },
  },
  form: {
    available: true,
    use: 'form {ask, fields [{id, label, type text|long|number|one|many|switch|date|time, options?, checks?}], submit, wait?}: two or more answers from the person (never a numbered list of questions)',
    guide: [
      `form: one to ${L.fieldsMax} small facts at once.`,
      `Fields: ask (up to ${L.ask}), fields (id, label up to ${L.fieldLabel}, type, value, options, checks), submit (what pressing it does, up to ${L.submit}), wait, irreversible, critical, assumption (up to ${L.assumption}; critical needs it), default (values by field id; needed with wait).`,
      'type: text, long, number, range, one, many, switch, date, time, file. one and many need options.',
      'checks, a closed list: required, min, max, length, one_of, email, url. There is no regex.',
      'On Auto a form waits only if irreversible or critical (a decision that matters and their words do not settle); a minor ambiguity is not critical.',
      `Refused: more than ${L.fieldsMax} fields, a field asking for a secret (send the person to Settings), a submit label that reads as an approval.`,
    ].join('\n'),
    example: {
      kind: 'form',
      spec: {
        ask: 'Where should the notes go?',
        fields: [
          { id: 'name', label: 'Notebook name', type: 'text', checks: { required: true, length: 60 } },
          { id: 'sync', label: 'Keep a copy on disk', type: 'switch', value: true },
        ],
        submit: 'Create the notebook',
      },
    },
  },
  compare: {
    available: true,
    use: 'compare {title?, attributes [{id, label}], items [{id, label, cells in attribute order}]}: two to six things where the differences are the point (not a Markdown table)',
    guide: [
      'compare: the differences between things are the point.',
      `Fields: title (up to ${L.title}), items (${L.compareItemsMin} to ${L.compareItemsMax}: id, label, cells), attributes (${L.compareAttrsMin} to ${L.compareAttrsMax}: id, label), note. view and params are not drawn yet.`,
      `cells: one value for each attribute, in the attributes' order, each up to ${L.cell} characters.`,
      `Refused: fewer than ${L.compareItemsMin} items or ${L.compareAttrsMin} attributes, more than ${L.compareItemsMax} items by ${L.compareAttrsMax} attributes, every attribute the same for all items.`,
    ].join('\n'),
    example: {
      kind: 'compare',
      spec: {
        title: 'Two ways to store runs',
        items: [
          { id: 'pg', label: 'Postgres', cells: ['Yes', 'Slower to set up'] },
          { id: 'file', label: 'Files', cells: ['No', 'Nothing to set up'] },
        ],
        attributes: [
          { id: 'query', label: 'Can query' },
          { id: 'setup', label: 'Setup' },
        ],
      },
    },
  },
  action: {
    available: true,
    use: 'action {title, why, actions [{id, label, action}]}: something NVX Ancile can do next, offered not done',
    guide: [
      'action: offer up to 3 things NVX Ancile can do next.',
      `Fields: title (up to ${L.title}), why (up to ${L.why}), actions (id, label up to ${L.actionLabel}, action: a registry action id).`,
      "Pressing one is the person's own act; nothing runs by itself, and each press asks the gate.",
      'After outside content the card is allowed and carries a note.',
      'Refused: an action that is not in the registry, a destructive one first, a label with Approve, Allow or Grant.',
    ].join('\n'),
    example: {
      kind: 'action',
      spec: {
        title: 'Keep going from here',
        why: 'The plan is ready to look at.',
        actions: [{ id: 'new', label: 'Start a new thread', action: 'new-thread' }],
      },
    },
  },
  diagram: {
    available: true,
    use: 'diagram: how parts connect (the spec diagram_emit takes)',
    guide: [
      'diagram: how parts connect. The spec is the one diagram_emit takes: title, nodes (id, label, kind), links (from, to, kind, label), groups.',
      'Prefer diagram_emit. The result is the same; a surface holds it with the other kinds.',
    ].join('\n'),
    example: {
      kind: 'diagram',
      spec: {
        title: 'How a message is answered',
        nodes: [
          { id: 'web', label: 'Cockpit', kind: 'service' },
          { id: 'core', label: 'Core', kind: 'service' },
        ],
        links: [{ from: 'web', to: 'core', kind: 'calls', label: 'HTTP' }],
      },
    },
  },
  chart: {
    available: true,
    use: 'chart {view, params, question? trend|compare|share, lead? largest|trend|change, note?}: a trend, ranking or share, never the data',
    after: DATA_AFTER,
    guide: [
      'chart: a shape in data (a trend, a ranking, a share), drawn from a view. You name the view; Core fills the data and writes the headline. You never see or send a row.',
      `Fields: view, params, question (trend, compare, share, distribution, relation, density: NVX Ancile picks the picture), mark (an override: ${CHART_MARKS.join(', ')}), lead (which finding leads: ${VIEW_FINDINGS.join(', ')}; Core writes the sentence), split (how a view splits its series), note (up to ${L.note}, your own words), peek (true returns a digest of at most ${VIEW_LIMITS.peekTokens} tokens, never rows).`,
      'Views:',
      ...viewGuideLines('chart'),
      HEADLINE,
      'Refused: a view or param that does not exist, a mark or question the view does not suit, a finding it cannot compute, no data, one number (write it).',
    ].join('\n'),
    example: {
      kind: 'chart',
      spec: { view: 'usage.spend', params: { by: 'model', days: 30 }, question: 'compare', lead: 'largest' },
    },
  },
  table: {
    available: true,
    use: 'table {view, params, columns?, sort?}: rows to scan and sort',
    after: DATA_AFTER,
    guide: [
      'table: many rows the person will scan, sort or filter, drawn from a view. You name the view; Core fills the rows. You never see or send a row.',
      `Fields: view, params, columns (the view's own column ids, 2 to ${VIEW_LIMITS.columns}; absent shows its defaults), sort (by: a column id, dir: asc or desc; the person can change it), note (up to ${L.note}), peek (true returns a digest of at most ${VIEW_LIMITS.peekTokens} tokens, never rows).`,
      'Views:',
      ...viewGuideLines('table'),
      HEADLINE,
      'Refused: a view, param or column that does not exist, fewer than 3 rows (write a list).',
    ].join('\n'),
    example: {
      kind: 'table',
      spec: {
        view: 'runs.recent',
        params: { days: 7, failed: true },
        columns: ['started', 'flow', 'reason'],
      },
    },
  },
  timeline: {
    available: true,
    use: 'timeline {view, params}: steps in order with durations',
    after: DATA_AFTER,
    guide: [
      'timeline: what happened in order and for how long (a run, its steps), drawn from a view. You never send an event.',
      `Fields: view, params, note (up to ${L.note}), peek (true returns a digest of at most ${VIEW_LIMITS.peekTokens} tokens, never rows).`,
      'Views:',
      ...viewGuideLines('timeline'),
      HEADLINE,
      'Refused: a view or param that does not exist, no events (the refusal says which runs exist).',
    ].join('\n'),
    example: { kind: 'timeline', spec: { view: 'runs.timeline', params: { run: 'latest' } } },
  },
  figures: {
    available: true,
    use: 'figures {view, params}: numbers beside a comparison',
    after: DATA_AFTER,
    guide: [
      'figures: two to four numbers that mean something beside a comparison (this week against last), drawn from a view. You never send a number.',
      `Fields: view, params, note (up to ${L.note}), peek (true returns a digest of at most ${VIEW_LIMITS.peekTokens} tokens, never rows).`,
      'Views:',
      ...viewGuideLines('figures'),
      HEADLINE,
      'Refused: a view or param that does not exist, one figure (write it), a figure with nothing to compare it with.',
    ].join('\n'),
    example: { kind: 'figures', spec: { view: 'usage.figures', params: { days: 7 } } },
  },
  // DI3e: work in progress.
  plan: PLAN_INFO,
  changes: CHANGES_INFO,
  schedule: SCHEDULE_INFO, // DI3f
  memory: MEMORY_INFO, // DI3f
  compose: COMPOSE_INFO, // CMP1
  canvas: CANVAS_INFO, // CMP1b
};

/**
 * What the person chose for the cards a model may draw (Settings > Answers, `reading.surfaceCards`):
 * `premade` leaves compose out, `custom` makes compose the default, `both` prefers a pre-made kind and falls back to
 * compose. Read when the tool's description is built.
 */
export const SURFACE_CARDS_MODES = ['both', 'premade', 'custom'] as const;
export type SurfaceCardsMode = (typeof SURFACE_CARDS_MODES)[number];
export const DEFAULT_SURFACE_CARDS: SurfaceCardsMode = 'both';
export const asCardsMode = (v: unknown): SurfaceCardsMode =>
  (SURFACE_CARDS_MODES as readonly unknown[]).includes(v) ? (v as SurfaceCardsMode) : DEFAULT_SURFACE_CARDS;

/**
 * Whether the live canvas is offered (Settings > Answers, `reading.liveCanvas`, on by default). It is a card the model
 * writes itself, so "Pre-made only" leaves it out as it leaves compose out; the switch turns it off in every mode.
 */
export const DEFAULT_LIVE_CANVAS = true;
export const asLiveCanvas = (v: unknown): boolean => (typeof v === 'boolean' ? v : DEFAULT_LIVE_CANVAS);
export const canvasOffered = (mode: SurfaceCardsMode, canvas: boolean): boolean =>
  canvas && mode !== 'premade';

/** The kinds a model is told about for a mode, each as the line it reads. */
function kindLines(mode: SurfaceCardsMode, canvas = DEFAULT_LIVE_CANVAS): string[] {
  return AVAILABLE_SURFACE_KINDS.filter(
    (k) => (k !== 'compose' || mode !== 'premade') && (k !== 'canvas' || canvasOffered(mode, canvas)),
  ).map((k) => (k === 'compose' && mode === 'custom' ? COMPOSE_USE_DEFAULT : SURFACE_CATALOG[k].use));
}

export const SURFACE_KIND_LIST: readonly SurfaceKind[] = SURFACE_KINDS;
/** The kinds drawn and checked today. */
export const AVAILABLE_SURFACE_KINDS: readonly SurfaceKind[] = SURFACE_KINDS.filter(
  (k) => SURFACE_CATALOG[k].available,
);

export const isSurfaceKind = (k: string): k is SurfaceKind =>
  (SURFACE_KINDS as readonly string[]).includes(k);

/** The guide a call with a kind and no spec returns: the kind's fields, limits, refusals and one example. */
export function surfaceGuide(kind: SurfaceKind): string {
  const info = SURFACE_CATALOG[kind];
  return info.example ? `${info.guide}\nExample: ${JSON.stringify(info.example)}` : info.guide;
}

/**
 * The index `kind: "?"` returns: the rule first, then one line for each kind. 25 Nov: the rule used to say "only
 * when", and a model in a real thread said it had no map tool until it was pushed; it now says to draw.
 */
export function surfaceIndex(
  extra: readonly string[] = [],
  mode: SurfaceCardsMode = 'both',
  canvas = DEFAULT_LIVE_CANVAS,
): string {
  return [
    'Draw it when a picture, map, diagram, 3D view, chart or comparison would help, or the person must choose, fill something in or compare many things; never say you have no drawing tool. Otherwise write.',
    `Up to ${L.perAnswer} cards an answer. Call with a kind and no spec to read that kind's guide.`,
    ...kindLines(mode, canvas),
    surfaceViewsLine(),
    ...extra,
  ].join('\n');
}

/**
 * The live lookups (lookup-views.ts), said once with the whole call each is drawn by: the weather or a US stock is
 * drawn from them, never fetched by hand. 25 Nov: a model wrote the view id as the kind and took two tries, so the
 * shapes are spelled out (the kind, `view`, `params`) and the one slip is named.
 */
export const LIVE_VIEWS_LINE = `Live, no web request: figures {view:"${WEATHER}", params:{place}}; chart {view:"${WEATHER_HOURS}", params:{place}}; figures {view:"${STOCKS}", params:{tickers:["AAPL"], range:90}}; chart {view:"${STOCKS_PRICES}", params:{tickers:["AAPL","MSFT"], range:90}} (1-2 tickers on any exchange, like AAPL or BHP.AX; range 30|90|180|365). A view id goes in view, never in kind.`;

export function surfaceViewsLine(): string {
  // 25 Nov: the live lookups too, in one short line, so a chat model asked about the weather or a stock draws
  // them in one call instead of fetching web pages one approval at a time.
  return `Views (name one; Core fills in the data):${surfaceViews
    .list()
    .map((v) => `${viewShape(v)} ${v.kinds.join('/')}`)
    .join('; ')}. ${LIVE_VIEWS_LINE}`;
}

/** What a card is for, said to draw rather than to hold back (25 Nov: "I have no map tool", until pushed). */
const DRAW_IT =
  'Show it, do not describe it: when a picture, map, diagram, 3D view, chart or comparison would help, or the person must choose or fill something in, draw it as a card in place of prose, and never say you have no map or drawing tool.';
const DATA_KINDS_FOR = 'Chart, table, timeline and figures draw only the views listed below.';

/** The words before the kinds: they follow the person's choices (cards in answers, live canvas). */
function opening(mode: SurfaceCardsMode, live: boolean): string {
  const cap = `Up to ${L.perAnswer} cards an answer; otherwise write.`;
  if (mode === 'premade')
    return `Ask or show with a small typed surface the person can act on, in place of prose, when one of these kinds fits (chart, table, timeline and figures are for their own spend, runs, cache and usage, and live weather and US stock prices). ${cap} Meaning only: no layout, colour or Markdown; NVX Ancile draws it.`;
  const tiers =
    mode === 'custom'
      ? `Lay each one out yourself with compose${live ? '; canvas for a live one' : ''}.`
      : live
        ? 'Pre-made kind first; compose for a still picture; canvas for a live one.'
        : 'Pre-made kind first, then compose for any picture.';
  return `${DRAW_IT} ${tiers} ${cap} ${DATA_KINDS_FOR} Pre-made kinds take meaning only: no layout, colour or Markdown.`;
}

/**
 * The tool's description: when to draw, and one line for each kind drawn today (a pre-made kind, compose, canvas).
 * `canvas` is the person's switch for the live page (Settings > Answers); it is left out in "Pre-made only".
 */
export function surfaceToolDescription(
  mode: SurfaceCardsMode = 'both',
  canvas = DEFAULT_LIVE_CANVAS,
): string {
  return [
    opening(mode, canvasOffered(mode, canvas)),
    `Kinds: ${kindLines(mode, canvas).join('; ')}.`,
    surfaceViewsLine(),
    'Send kind and spec in one call (a kind alone returns its guide, "?" the index). Put the block it returns in your answer where the surface belongs; if a call fails, fix what it lists, once.',
  ].join(' ');
}
