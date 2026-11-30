/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: surfaces in an answer in the bar
 *  Ref      |  K4 · DI3c · spec DI3 §6.1 (rung 3), §6.3, §8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the cheapest ready model that answers in the bar also
 *           |  ask for one small surface (a choice, a comparison, an
 *           |  action card, or, once the views are wired, a chart or a
 *           |  table that names a view), and keep a surface when an
 *           |  answer is opened as a thread.
 *  How      |  One tool call, no second request. The bar cannot send a
 *           |  guide back, so the tool's description holds the fields
 *           |  of each offered kind (surface-catalog.ts guides). The
 *           |  model writes its words and may then call surface_emit
 *           |  once. Core puts the call to the permission gate on its
 *           |  real arguments, runs the same checker every surface
 *           |  passes, stores it and the bar draws it. A call that does
 *           |  not pass any of that is dropped, logged with a reason,
 *           |  and the words stand alone: there is no correction round
 *           |  in the bar ("Open as a thread" is where a longer
 *           |  exchange belongs). A question here never waits for a
 *           |  run (there is none): `wait`, `irreversible` and
 *           |  `critical` are removed before the check.
 *  Note     |  A surface made from an answer that used the person's
 *           |  sources is marked tainted (their text may have come from
 *           |  outside), so an action card carries the outside-content
 *           |  note. A private scope marks it private. Nothing here
 *           |  writes memory or runs an action: a card only offers.
 * ------------------------------------------------------------------
 */

import {
  AVAILABLE_SURFACE_KINDS,
  checkSurface,
  normaliseSurfaceCall,
  SURFACE_CATALOG,
  type Surface,
  type SurfaceKind,
  surfaceGuide,
} from '@nvx/contracts';
import type { Decider } from '../decisions/ask';
import type { ToolDef } from '../gateway/types';
import { log } from '../obs/logger';
import { registryActions, type SurfaceService } from '../surfaces/ask';
import { type Decided, decideView } from './decide';
import { KeystoneViews } from './views';

/** CMP1's custom card. */
const COMPOSE: SurfaceKind = 'compose';

/** The kinds the bar may offer a model (the rest need a run, a form's whole screen or a diagram's room). */
const BAR_KINDS: readonly SurfaceKind[] = [
  COMPOSE, // K5: CMP1's custom card; offered only once the catalogue draws it (kinds() filters)
  'choices',
  'compare',
  'action',
  'figures',
  'chart',
  'table',
  'timeline',
];

/** A question in the bar waits for nobody: a choice is answered or ignored, never held. */
const NEVER_HELD = ['wait', 'irreversible', 'critical', 'assumption'] as const;

export interface BarEmitContext {
  workspaceId: string;
  notebookId: string | null;
  threadId: string | null;
  traceId: string;
  /** The scope keeps its data on this computer. */
  private: boolean;
  /** The answer drew on the person's own sources or notes, whose text may have come from outside. */
  tainted: boolean;
}

export type BarEmit =
  | { ok: true; surface: Surface }
  | { ok: false; reason: 'unbound' | 'not_offered' | 'gate' | 'check' | 'store'; detail?: string };

/** The tool as the bar's model sees it. */
export const BAR_TOOL_NAME = 'surface_emit';

/** CMP1's setting `reading.surfaceCards`: pre-made kinds only, custom (compose) only, or both (the default). */
export type CardsSetting = 'premade' | 'custom' | 'both';
export const asCards = (v: unknown): CardsSetting => (v === 'premade' || v === 'custom' ? v : 'both');

/** K5: for a question about the world, one picture built from what the model knows, said to be so. */
export const KNOWLEDGE_ADDENDUM =
  ' For a question about the world, judge the shape of the answer, whatever the subject. When it has one, answer in one or two sentences and draw it with ONE surface from what you know, with surface_emit: a set of things with a value each (sizes, distances, prices, ratings, specs, the pins or parts of something), a sequence or cycle (steps, stages, phases, a timeline), a structure (layers, a hierarchy, a layout, how parts connect), or a few options set side by side. Use compose for a diagram, a grid, a table, an inline chart or a sequence; use compare for two to four options. Keep it small: at most about twelve rows or parts, short labels. A plain fact, a definition, a yes or no, or an opinion has no shape: words only. It is your own knowledge, not live data: never present figures as current, and say "from my own knowledge" in the words. Live prices and weather are the exception: for how a listed company\'s stock has done or what the weather is somewhere, draw figures or a chart bound to the live view (view lookup.stocks or lookup.stocks_prices with params {tickers, range}; lookup.weather with {place}), which NVX Ancile fills with today\'s data, and never say you cannot see prices or the weather.';

/**
 * The cards, when the model also has tools (keystone/toolbox.ts): up to three, only when the answer has a shape, and a
 * lookup's own cards are not drawn again. An approximate picture says so in its title.
 */
export const AGENT_ADDENDUM =
  ' Cards: when the answer has a shape, the card is part of the answer, not an extra: say the gist in one or two sentences, then call surface_emit with one to three cards. A shape is a set of things with a value each, a sequence or cycle (how something works, step by step), a structure (layers, a layout, a map, how parts connect), options side by side, a choice the person must make, or something NVX Ancile can do next. Use compose for a diagram, a map, a grid, a table, an inline chart or a sequence (a sketch block draws any diagram or map); compare for two to four options. Keep it small (about twelve parts, short labels). A plain fact has no shape: words only. A picture from your own knowledge or from pages you read says it is approximate in its title when it is, and never shows figures as live. Do not draw what a lookup already drew. Never describe a card in words as well.';

/** GEN2: the kind a half-written surface_emit call names, once its closing quote has arrived. */
export const kindOfPartial = (partial: string): string | undefined =>
  /"kind"\s*:\s*"([a-z0-9_-]{1,24})"/i.exec(partial)?.[1]?.toLowerCase();

/**
 * 26 Nov: this said "Most answers are words ... Only when the person must pick ..." and sat in front of the addenda that
 * ask for a picture of a cycle or a structure, so the model read the first and drew nothing (the live eval: "how does a
 * four stroke engine work" and "the layers of the OSI model" came back as paragraphs). It now adds the choice cases
 * without ruling the others out.
 */
export const BAR_SURFACE_ADDENDUM =
  ' When the person must pick between things you name, when several things are best compared side by side, or when you offer something NVX Ancile can do next, add one surface with surface_emit after your words. Never describe a surface in words as well.';

/** A call as models write it in, and as ours after the usual names are read as ours (title, select, string options). */
export type NormaliseCall = (raw: unknown) => { call: unknown; notes: string[] };

/** One kind's line for the tool: its compact shape when the catalogue carries one, else its whole guide. */
const lineFor = (k: SurfaceKind): string =>
  SURFACE_CATALOG[k].use.includes('{') ? SURFACE_CATALOG[k].use : surfaceGuide(k);

export class KeystoneSurfaces {
  /** The views this bar may draw with no model (empty until the registry is wired). */
  readonly views = new KeystoneViews();
  private service: SurfaceService | null = null;

  constructor(private readonly normalise: NormaliseCall = normaliseSurfaceCall) {}

  /** Wiring: the surface service, once Core has built it (wiring/di3c.ts). */
  bindService(service: SurfaceService): void {
    this.service = service;
  }

  bindViews(host: Parameters<KeystoneViews['bind']>[0]): void {
    this.views.bind(host);
  }

  get bound(): boolean {
    return this.service !== null;
  }

  /** The permission gate the surface service holds (the bar's tools go through it too), once main.ts has bound it. */
  get gate(): SurfaceService['deps']['gate'] {
    return this.service?.deps.gate;
  }

  private decider: { router: Decider; enabled: () => boolean } | null = null;

  /** Rung 2: the decision models' router, and whether the person has switched the route on (off until bound). */
  bindDecider(router: Decider, enabled: () => boolean): void {
    this.decider = { router, enabled };
  }

  /** A decision model's pick of one of the views the words missed, or null (off, private with no local model, a miss). */
  async decide(question: string, isPrivate: boolean, signal?: AbortSignal): Promise<Decided | null> {
    const d = this.decider;
    if (!d?.enabled()) return null;
    const list = this.views.list();
    if (!list.length) return null;
    return decideView(d.router, question, list, { private: isPrivate, ...(signal ? { signal } : {}) });
  }

  private cardsRead: (() => Promise<unknown>) | null = null;

  /** K5: where `reading.surfaceCards` is read from (at each question). Unbound or absent: both. */
  bindCards(read: () => Promise<unknown>): void {
    this.cardsRead = read;
  }

  async cards(): Promise<CardsSetting> {
    return asCards(await this.cardsRead?.().catch(() => undefined));
  }

  /** The kinds offered right now: the bar's own list, only those the catalogue draws today, and the person's choice of cards. */
  kinds(cards: CardsSetting = 'both'): SurfaceKind[] {
    return BAR_KINDS.filter((k) => AVAILABLE_SURFACE_KINDS.includes(k)).filter((k) =>
      cards === 'both' ? true : cards === 'custom' ? k === COMPOSE : k !== COMPOSE,
    );
  }

  /** The tool to offer, or none when nothing is bound or no kind is drawn. */
  tools(cards: CardsSetting = 'both'): ToolDef[] {
    if (!this.service) return [];
    const kinds = this.kinds(cards);
    if (!kinds.length) return [];
    return [
      {
        name: BAR_TOOL_NAME,
        // One call, so the shapes are in the description (there is no guide to read first), as the thread's tool does.
        description: [
          'Show one small surface the person can act on, after your words. Send kind and spec together in one call, shaped as below.',
          ...kinds.map(lineFor),
        ].join('\n'),
        inputSchema: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: kinds },
            spec: { type: 'object', description: "The kind's fields, as listed." },
          },
          required: ['kind', 'spec'],
          additionalProperties: false,
        },
      },
    ];
  }

  /** The model asked for a surface: gate, check, store. Never throws. */
  async fromModel(
    call: { tool: string; args: unknown; callId: string },
    ctx: BarEmitContext,
  ): Promise<BarEmit> {
    const service = this.service;
    if (!service) return { ok: false, reason: 'unbound' };
    // The names models already use are read as ours first; the gate below still sees the arguments as sent.
    const { call: read, notes } = this.normalise(call.args);
    if (notes.length) log.info({ notes }, 'keystone.surface_read_as');
    const raw = (read ?? {}) as { kind?: unknown; spec?: unknown };
    const kind = typeof raw.kind === 'string' ? raw.kind : '';
    if (call.tool !== BAR_TOOL_NAME || !this.kinds(await this.cards()).includes(kind as SurfaceKind))
      return { ok: false, reason: 'not_offered', detail: kind || call.tool };
    if (!raw.spec || typeof raw.spec !== 'object' || Array.isArray(raw.spec))
      return { ok: false, reason: 'check', detail: 'no spec' };
    const spec = { ...(raw.spec as Record<string, unknown>) };
    for (const k of NEVER_HELD) delete spec[k];

    const scope = { threadId: ctx.threadId, notebookId: ctx.notebookId };
    // The gate decides on the real arguments, here, now. The bar can only show: an ask or a refusal drops the call.
    const gate = service.deps.gate;
    if (!gate) return { ok: false, reason: 'gate', detail: 'no gate' };
    const decision = await gate
      .check({
        userId: 'owner',
        principal: 'agent:default',
        action: 'surface.emit',
        resource: `surface:thread/${ctx.threadId ?? 'none'}`,
        toolTier: 'auto',
        destructive: false,
        scope: { ...scope, workspaceId: ctx.workspaceId },
        runId: null,
        traceId: ctx.traceId,
        tool: BAR_TOOL_NAME,
        args: call.args,
        callId: call.callId,
      })
      .catch(() => null);
    if (decision?.outcome !== 'allow')
      return { ok: false, reason: 'gate', detail: decision?.outcome ?? 'error' };

    const checked = checkSurface(
      { kind, spec },
      { actions: registryActions, tainted: ctx.tainted, earlier: [] },
    );
    if (!checked.ok) return { ok: false, reason: 'check', detail: checked.problems[0]?.message };

    try {
      const surface = await service.deps.store.create({
        workspaceId: ctx.workspaceId,
        threadId: null,
        notebookId: ctx.notebookId,
        runId: null,
        callId: null,
        kind: checked.call.kind,
        spec: checked.call.spec as unknown as Record<string, unknown>,
        source: 'model',
        private: ctx.private,
        tainted: ctx.tainted,
        // A choice can be picked in the bar (so it is stored open); nothing waits on it.
        wait: checked.call.kind === 'choices',
        deadline: null,
      });
      return { ok: true, surface };
    } catch (err) {
      log.warn({ err }, 'a Keystone surface could not be stored');
      return { ok: false, reason: 'store' };
    }
  }

  /**
   * "Open as a thread" carries the surface: a copy of its own in the new thread (the thread owns it, so deleting
   * the thread deletes it), with the answer given in the bar kept on it. Null when it is gone.
   */
  async carry(id: string, thread: { id: string; notebookId: string | null }): Promise<Surface | null> {
    const service = this.service;
    if (!service) return null;
    const had = await service.read(id);
    if (!had) return null;
    const copy = await service.deps.store.create({
      workspaceId: service.deps.workspaceId,
      threadId: thread.id,
      notebookId: thread.notebookId,
      runId: null,
      callId: null,
      kind: had.kind,
      spec: had.spec,
      source: had.source,
      private: had.private,
      tainted: had.tainted,
      wait: had.status === 'answered',
      deadline: null,
    });
    // Answered in the bar: the thread shows the pick, as the bar did.
    if (had.status === 'answered' && had.answer)
      return (await service.deps.store.settle(copy.id, 'answered', had.answer)) ?? copy;
    return copy;
  }
}
