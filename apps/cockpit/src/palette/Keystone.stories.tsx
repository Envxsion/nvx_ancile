/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Keystone, the everything bar
 *  Ref      |  K2a · UR3 contract palette.keystone · LI1 (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: Now, typing, each
 *           |  prefix as a chip, a tool's answer, a command's preview,
 *           |  one question, a confirm, a guide answer (and one past
 *           |  its re-check date), no results, a slow source, Core
 *           |  away, a private notebook, Pro, and a workspace of two
 *           |  hundred threads with words that do not break.
 *  How      |  A stage: Keystone is a layer over the window. Most states
 *           |  open it with its words already in (the way the app opens
 *           |  it with a query), so the drawing never waits on typing;
 *           |  `typing` and `focus` use real keys. Every call it makes
 *           |  to Core is answered here, so nothing reaches a network.
 * ------------------------------------------------------------------
 */

import { CommandPanel, commandClass } from '@nvx/aperture';
import type { KeystoneCitation, Surface } from '@nvx/contracts';
import { type ReactNode, useEffect, useReducer, useState } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { keystone as keystoneContract } from '../contracts/keystone';
import { models as demoModels } from '../fixtures/demo';
import { registerChapter } from '../help/articles';
import { AnswerView } from '../keystone/AnswerView';
import { type AskState, IDLE } from '../keystone/ask';
import { ChainRun, type ChainStep, parseChain } from '../keystone/chain';
import { setWebState } from '../keystone/providers';
import { RunView } from '../keystone/RunView';
import { useConnection } from '../lib/connection';
import { keys } from '../lib/data';
import type { NotebookView, ThreadSummary } from '../lib/types';
import { emit, resetSignals } from '../runtime/signals';
import { usePrefs } from '../state/prefs';
import { type PaletteScope, useUi } from '../state/ui';
import { resetCommandHistory } from '../terminal/history';
import { Palette } from './Palette';

const NOTEBOOKS: NotebookView[] = [
  {
    id: 'nb_research',
    title: 'Research',
    sources: 4,
    threads: 3,
    updatedAt: '2026-11-06T09:00:00Z',
    color: 'azure',
  },
  {
    id: 'nb_gauges',
    title: 'nvx-gauges',
    sources: 0,
    threads: 1,
    updatedAt: '2026-11-05T09:00:00Z',
    color: 'moss',
  },
];

const threadsOf = (
  c: StoryCtx,
  n: { normal: number; hard: number } = { normal: 6, hard: 200 },
): ThreadSummary[] =>
  c.list(n, (i) => ({
    id: `thr_${i}`,
    title:
      i === 0
        ? 'Tide tables'
        : i === 1
          ? 'Drift study'
          : i % 7 === 0
            ? c.str.title
            : i % 11 === 0
              ? c.str.unbroken
              : `Thread number ${i + 1}`,
    notebookId: i % 2 ? 'nb_research' : null,
    updatedAt: c.ago(i * 3_600_000),
    branches: 1,
    ...(i === 1 ? { tags: ['drift'] } : {}),
  }));

/** A guide article for the answers (one fresh, one past its re-check date). */
registerChapter({
  id: 'gallery-keystone',
  title: 'Gallery',
  articles: [
    {
      id: 'gallery-costs',
      title: 'Why an answer costs money',
      summary: 'What you pay for, answer by answer.',
      checked: '2026-10-30',
      body: `### What you pay for
A model you pay for by the token charges for what it reads and what it writes, so a long thread costs more. A plan or a model on this computer costs nothing per token.`,
    },
    {
      id: 'gallery-old',
      title: 'Where your chat is kept',
      summary: 'Every thread lives in the data folder on this computer.',
      checked: '2025-01-10',
      body: 'Every thread lives in the data folder on this computer, and an engine keeps a session file of its own.',
    },
  ],
});

/** Every call Keystone makes to Core, answered with something calm (Command.stories.tsx uses it too). */
export function keystoneCore(c: StoryCtx, o: { search?: unknown } = {}) {
  quietCore(c);
  // First, so the more particular /threads/search below wins (a later declaration is matched first).
  c.api('GET', '/threads/*', never);
  // The thread on screen (the confirm state): its parts stay on their way, the bar does not need them.
  for (const part of ['path', 'scope', 'cache-state', 'task-state'])
    c.api('GET', `/threads/*/${part}`, never);
  c.api('GET', '/flows/resolve', never);
  c.api('GET', '/repos/linked', never);
  // Opening the bar gives Core the guide once (guideBrief.ts): Core holds a version, and is sent the guide.
  c.api('GET', '/keystone/guide', { version: 'gallery' });
  c.api('PUT', '/keystone/guide', {});
  c.api('GET', '/threads/search', o.search ?? { items: [] });
  c.api('POST', '/search', { hits: [], mode: 'text', embedder: null, ms: 3 });
  c.api('GET', '/memory/search', { items: [] });
  c.api('GET', '/notes/search', { items: [] });
  c.api('GET', '/notebooks/*/notes', { items: [] });
  c.api('GET', '/notebooks/*/sources', { items: [] });
  c.api('GET', '/runs', { items: [] });
  c.api('GET', '/approvals', { items: [], next_cursor: null });
  c.api('GET', '/approvals/records', { items: [], next_cursor: null });
  c.api('GET', '/automations', { items: [], next_cursor: null });
  c.api('GET', '/usage', {
    range: 'day',
    tz: 'Australia/Sydney',
    from: c.ago(3_600_000),
    to: c.ago(0),
    bucket: 'hour',
    totals: { input_tokens: 1200, output_tokens: 800, cached_tokens: 0, cost_usd: 0.42, answers: 3 },
    series: [],
    by_engine: [],
    by_model: [],
    by_purpose: [],
    by_provider: [],
  });
  c.api('GET', '/claude-code/plan-limits', { available: false, windows: [] });
  c.api('GET', '/local-models', never);
  c.api('GET', '/search/engines', {}, 404);
  c.api('GET', '/user-commands', { items: [] });
  // DI3c: the views Keystone can draw an answer with (none here: the list is what the bar matches a question against).
  c.api('GET', '/keystone/views', { views: [] });
  // IL1a: the learned records Keystone reads for "which model is best" (nothing learned yet).
  c.api('GET', '/signals', {
    records: [],
    min_sample: 20,
    half_life_days: 30,
    daily_cap: 8,
    private_shared: false,
    explored_today: 0,
    explore_cap: 20,
  });
}

interface Open {
  scope?: PaletteScope;
  text?: string;
  threads?: ThreadSummary[];
  notebooks?: NotebookView[];
  search?: unknown;
  pro?: boolean;
  approvals?: number;
}

function bar(c: StoryCtx, o: Open = {}) {
  keystoneCore(c, o.search === undefined ? {} : { search: o.search });
  resetSignals();
  resetCommandHistory();
  setWebState('no');
  useConnection.setState({ status: 'online' });
  usePrefs.setState((s) => ({ prefs: { ...s.prefs, keyboard: { ...s.prefs.keyboard, triggers: {} } } }));
  useUi.setState({ demo: false });
  c.query(keys.models, demoModels);
  c.query(keys.notebooks, o.notebooks ?? NOTEBOOKS);
  c.query(keys.threads, { pages: [{ items: o.threads ?? threadsOf(c), next: null }], pageParams: [null] });
  c.query(
    keys.approvals,
    Array.from({ length: o.approvals ?? 0 }, (_, i) => ({
      id: `apr_${i}`,
      tool: 'shell',
      action: 'run',
      resource: 'x',
      tier: 'gated',
      argsPreview: 'x',
      suggestions: [],
      reason: 'x',
    })),
  );
  if (o.pro) c.query(['license', 'details'], { build: 'pro', status: { tier: 'pro' } });
  useUi.getState().openPalette(o.scope ?? 'all', o.text ?? '');
  return <Palette />;
}

/* ---- K4a: an answer in place, a chain, a held command ------------------------------------------ */

/** The bar's own frame, around a view that takes the list's place. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className={commandClass()}>
      <CommandPanel pro={false}>{children}</CommandPanel>
    </div>
  );
}

const noop = () => undefined;
const CITES: KeystoneCitation[] = [
  {
    n: 1,
    kind: 'passage',
    title: 'Drift tolerances, 2026 revision',
    snippet: 'Drift is measured weekly against the tolerance of 0.02 set in the method.',
    notebook_id: 'nb_research',
    source_id: 'src_1',
  },
  {
    n: 2,
    kind: 'message',
    title: 'Drift study',
    snippet: 'The sampling rate was changed on 3 March, and the drift began the week after.',
    notebook_id: 'nb_research',
    thread_id: 'thr_1',
    message_id: 'msg_1',
  },
];
const asked = (over: Partial<AskState>): AskState => ({
  ...IDLE,
  question: 'Why did the drift grow after March?',
  ...over,
});
const SMALL = { id: 'box/small', name: 'Small model', tier: 'fast', local: false } as const;

/** Set an attribute on the page for as long as a state is drawn (Still). */
function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const stored = (over: Partial<Surface>): Surface => ({
  id: 'sf_aaaaaaaaaaaaaaaa',
  thread_id: null,
  notebook_id: null,
  run_id: null,
  kind: 'compare',
  spec: {},
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-24T00:00:00.000Z',
  answered_at: null,
  ...over,
});

/** A model's surface in the bar: a choice is stored open (so it can be picked), the rest are just shown. */
const modelSurface = (kind: string, spec: Record<string, unknown>): NonNullable<AskState['surface']> => ({
  surface: stored({
    id: 'sf_bbbbbbbbbbbbbbbb',
    kind,
    spec,
    status: kind === 'choices' ? 'waiting' : 'shown',
  }),
  box: kind === 'action' ? 'compact' : 'regular',
  rung: 3,
  line: null,
  view: null,
  data: [],
  done: true,
});

/** What a view drew with no model: Part B's data kinds draw the real thing; a comparison stands in until then. */
const viewSurface = (isPrivate = false): NonNullable<AskState['surface']> => ({
  surface: stored({
    source: 'ancile',
    private: isPrivate,
    spec: {
      title: 'Spend by model, last 7 days',
      items: [
        { id: 'sm', label: 'Small model', cells: ['$0.41', '1.8M'] },
        { id: 'big', label: 'Frontier model', cells: ['$3.20', '212k'] },
      ],
      attributes: [
        { id: 'cost', label: 'Spend' },
        { id: 'tok', label: 'Tokens' },
      ],
    },
  }),
  box: 'regular',
  rung: 1,
  line: 'Drawn from your usage records. No model was asked.',
  view: 'usage.spend',
  data: [],
  done: true,
});

function AnswerStage({ state }: { state: AskState }) {
  return (
    <Frame>
      <AnswerView state={state} onBack={noop} onOpenThread={noop} onOpenCitation={noop} />
    </Frame>
  );
}

/** A chain (or one command) that has run as far as it can and is waiting at a question. */
function RunStage({
  steps,
  friction,
  title,
}: {
  steps: ChainStep[];
  friction: Record<string, 'hold' | 'type'>;
  title: string;
}) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [run] = useState(
    () =>
      new ChainRun(steps, {
        friction: () => friction,
        exec: async (_s, _in, i) => ({
          output: i === 0 ? { threads: [{ id: 'thr_0', title: 'Tide tables' }] } : { done: true },
          said: i === 0 ? 'Found 1 thread' : 'Done',
        }),
        onChange: bump,
      }),
  );
  useEffect(() => {
    void run.start();
  }, [run]);
  return (
    <Frame>
      <RunView run={run} title={title} onClose={noop} />
    </Frame>
  );
}

const CHAIN_TEXT = 'threads about tide › export as markdown';
const chainSteps = (): ChainStep[] =>
  parseChain(CHAIN_TEXT, { notebooks: NOTEBOOKS, threads: [], verbs: [] })?.steps ?? [];

const type = (text: string): Step[] => [{ do: 'type', target: 'input', text, page: true }];
const stage = { width: 360, at: ['centre'] } as const;
const S = (render: (c: StoryCtx) => ReturnType<typeof bar>, play?: Step[]) => ({
  render,
  ...(play ? { play } : {}),
  stage,
});

export default defineStories({
  id: 'palette.keystone',
  title: 'Keystone',
  minTile: [360, 320],
  maturity: 'draft',
  contract: keystoneContract,
  meta: { layer: 4, intent: 'write', attention: 'medium' },
  states: {
    // The template's states.
    loading: S((c) => bar(c, { search: never, text: 'tide' })),
    empty: S((c) => bar(c, { threads: [], notebooks: [] })),
    error: na('A source that fails is left out quietly; the others still show (see partial).'),
    partial: S((c) => bar(c, { search: never, text: 'drift' }), [{ do: 'wait', ms: 1900 }]),
    // Clarity pass (25 Nov): places that did not answer are named on a status line of their own, with Try again, never
    // squeezed into the row of key hints; the scope is a chip in the input row that comes off; Filters is a word.
    slowPlaces: S(
      (c) => {
        const node = bar(c, { search: never, text: 'drift' });
        for (const [method, path] of [
          ['POST', '/search'],
          ['GET', '/memory/search'],
          ['GET', '/notes/search'],
          ['GET', '/runs'],
          ['GET', '/automations'],
        ] as const)
          c.api(method, path, never);
        return node;
      },
      [{ do: 'wait', ms: 2400 }],
    ),
    scopeChip: S((c) => bar(c, { text: '/effects' })),
    filtersOpen: S(
      (c) => bar(c, { text: 'drift tolerance' }),
      [{ do: 'click', target: '.ap-cmd__chip', page: true }],
    ),
    // An answer taller than the bar scrolls inside it: the head and the actions stay, the cut edge fades.
    tallAnswer: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'weather in Melbourne and the next twelve hours',
          surface: viewSurface(),
          more: [
            { ...viewSurface(), surface: stored({ ...viewSurface().surface, id: 'sf_cccccccccccccccc' }) },
            { ...viewSurface(), surface: stored({ ...viewSurface().surface, id: 'sf_dddddddddddddddd' }) },
            { ...viewSurface(), surface: stored({ ...viewSurface().surface, id: 'sf_eeeeeeeeeeeeeeee' }) },
          ],
          model: SMALL,
          text: 'The figures above are from your usage records, drawn by NVX Ancile with no model asked. The rest is a short reading of them: the small model cost far less than the large one for the same week, and most of its tokens were cached.',
          citations: CITES,
          cited: [1, 2],
        })}
      />
    )),
    cancelled: na('Escape steps back (the panel, then the chip) and then closes; nothing to draw.'),
    offline: S((c) => {
      const node = bar(c, { text: 'tide' });
      useConnection.setState({ status: 'offline' });
      return node;
    }),
    private: S((c) => {
      const node = bar(c, { text: 'drift' });
      emit('privacy', { private: true });
      return node;
    }),
    noKey: na('Keystone never calls a model, so there is no key to miss.'),
    overBudget: na('Keystone spends nothing, so there is no limit to be over.'),
    modelUnavailable: na('A model is a result here; one that cannot answer says why on its own row.'),

    // The contract's shared states.
    rest: S((c) => bar(c)),
    focus: S(
      (c) => bar(c, { text: 'thread' }),
      [{ do: 'press', key: 'ArrowDown', target: 'input', page: true }],
    ),
    noMatch: S((c) => bar(c, { text: 'zzzzqx' })),
    stale: S((c) => bar(c, { text: '?where is my chat kept' })),
    aLotOfData: S((c) => bar(c, { threads: threadsOf(c, { normal: 200, hard: 200 }), text: 'thread' })),
    hardText: S((c) =>
      bar(c, { threads: threadsOf(c, { normal: 40, hard: 40 }), text: c.str.unbroken.slice(0, 12) }),
    ),
    pro: S((c) => bar(c, { pro: true, approvals: 1 })),

    // Its own.
    now: S((c) => {
      const node = bar(c, { approvals: 2 });
      emit('agents.working', { count: 3 });
      resetCommandHistory([
        {
          id: 'cmd_1',
          tab: 'term_shell',
          command: 'uv run pytest tests/test_drift.py',
          code: 1,
          ms: 810,
          startedAt: Date.now() - 60_000,
          endedAt: Date.now() - 59_000,
          agent: false,
        },
      ]);
      return node;
    }),
    typing: S((c) => bar(c), type('tide')),
    prefixCommands: S((c) => bar(c, { text: '>' })),
    prefixAgents: S((c) => bar(c, { text: '@' })),
    prefixTags: S((c) => {
      const node = bar(c, { text: '#' });
      c.api('GET', '/tags', {
        items: [
          { tag: 'drift', count: 2 },
          { tag: 'energy', count: 5 },
        ],
      });
      return node;
    }),
    prefixSettings: S((c) => bar(c, { text: '/' })),
    prefixAsk: S((c) => bar(c, { text: '?' })),
    prefixWeb: S((c) => {
      const node = bar(c, { text: '!weather' });
      // The search layer answers: `!` is a chip.
      setWebState('yes');
      c.api('POST', '/search/query', {
        results: [
          {
            url: 'https://example.org/forecast',
            title: 'Forecast for the coast',
            snippet: 'Wind easing by evening.',
            site: 'example.org',
          },
        ],
      });
      useUi.getState().openPalette('all', '!weather');
      return node;
    }),
    prefixCost: S((c) => bar(c, { text: '$200k tokens on Sonnet 5.5' })),
    prefixFiles: S((c) => {
      const node = bar(c, { text: '~drift tolerance' });
      c.api('POST', '/search', {
        hits: [
          {
            kind: 'chunk',
            chunk_id: 'chk_1',
            source_id: 'src_1',
            source_title: 'Drift tolerances, 2026 revision',
            text: 'Drift is measured weekly against the tolerance of 0.02 set in the method.',
            heading_path: ['Method', 'Tolerances'],
            page: 3,
            char_start: 10,
            char_end: 80,
            score: 0.8,
            rerank_score: null,
            ranks: { vector: 1, text: 1 },
            version: 1,
          },
        ],
        mode: 'hybrid',
        embedder: 'bge-small',
        ms: 9,
      });
      return node;
    }),
    toolAnswer: S((c) => bar(c, { text: '200k tokens on Sonnet 5.5' })),
    commandPreview: S((c) => bar(c, { text: 'open the terminal in nvx-gauges' })),
    oneQuestion: S((c) =>
      bar(c, {
        text: 'switch to drift',
        notebooks: [
          { id: 'nb_1', title: 'Drift one', sources: 0, threads: 0, updatedAt: c.ago(0) },
          { id: 'nb_2', title: 'Drift two', sources: 0, threads: 0, updatedAt: c.ago(0) },
        ],
      }),
    ),
    confirm: {
      ...S(
        (c) => bar(c, { text: 'delete this thread' }),
        [{ do: 'press', key: 'Enter', target: 'input', page: true }],
      ),
      route: '/t/thr_0',
    },
    guideAnswer: S((c) => bar(c, { text: '?why did this answer cost money' })),
    // K4a: an answer in place, in each of its states, then a chain and a held command.
    answerStreaming: S(() => (
      <AnswerStage
        state={asked({
          phase: 'streaming',
          model: SMALL,
          text: 'Drift grew after the March change to the sampling rate [1]. A second',
          citations: [CITES[0] as KeystoneCitation],
        })}
      />
    )),
    answerCitations: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          model: SMALL,
          text: 'Drift grew after the March change to the sampling rate [1]. The study thread says the same [2].',
          citations: CITES,
          cited: [1, 2],
        })}
      />
    )),
    answerPrivateNoModel: S(() => (
      <AnswerStage
        state={asked({
          phase: 'error',
          private: true,
          error: {
            code: 'keystone.needs_local_model',
            title: 'This notebook is private, so the answer needs a model on this computer',
            hint: 'Nothing was searched or sent. Pull a model with Ollama or turn on a compute node you run, then ask again.',
          },
        })}
      />
    )),
    // DI3c: the answer carries a surface. A view drew it with no model; a model's own surface above its words; an
    // action card read as the preview row; the same in a private notebook; the same under Still.
    surfaceFromView: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'spend by model this week',
          surface: viewSurface(),
        })}
      />
    )),
    // K5: the weather, drawn with no model: figures and the hours (a comparison stands in until the data kinds draw
    // the real thing in the gallery), the line that says where it is from, and no words. Then the guide explainer:
    // a few words, one action card that does the thing, and the section it came from (Core writes that line).
    surfaceWeather: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'weather in Melbourne',
          surface: {
            ...viewSurface(),
            line: 'Melbourne, Victoria, Australia: Partly cloudy, feels like 17°C, wind 14 km/h SW. From Open-Meteo. No model asked.',
            view: 'lookup.weather',
            surface: stored({
              source: 'ancile',
              spec: {
                title: 'Weather in Melbourne',
                items: [{ id: 'now', label: 'Now', cells: ['19°C', '22°C', '11°C', '20%'] }],
                attributes: [
                  { id: 'now', label: 'Now' },
                  { id: 'high', label: 'High today' },
                  { id: 'low', label: 'Low today' },
                  { id: 'rain', label: 'Rain chance' },
                ],
              },
            }),
          },
        })}
      />
    )),
    // K5b: two stocks drawn with no model. The figures and the line chart are drawn by Core's data in the app; the
    // gallery has no Core, so a comparison stands in (last close, change, volatility). The line is the part to
    // read: where it is from, as of when, that it is not advice, and that no model was asked.
    surfaceStocks: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'compare Apple and Microsoft stock price and volatility this year',
          surface: {
            ...viewSurface(),
            line: 'From Yahoo Finance, as of 24 Nov 2026. Not financial advice. No model asked.',
            view: 'lookup.stocks',
            surface: stored({
              source: 'ancile',
              spec: {
                title: 'AAPL, MSFT: price, change and volatility, last 365 days',
                items: [
                  { id: 'AAPL', label: 'AAPL', cells: ['$354', 'up 28%', '27%'] },
                  { id: 'MSFT', label: 'MSFT', cells: ['$478', 'down 3%', '22%'] },
                ],
                attributes: [
                  { id: 'close', label: 'Last close' },
                  { id: 'change', label: 'Change since 25 Nov 2025' },
                  { id: 'vol', label: 'Volatility, a year' },
                ],
              },
            }),
          },
        })}
      />
    )),
    surfaceGuideExplainer: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'how do I float a window?',
          model: SMALL,
          text: 'Press Ctrl Alt F with a pane in focus, and it floats as a window.\n\nFrom the guide: Panes and floating windows › Float a pane.',
          surface: {
            ...modelSurface('action', {
              title: 'Float this pane',
              why: 'Floats the pane you are in as a window. Nothing floats until you do.',
              actions: [{ id: 'float', label: 'Float this pane', action: 'float-pane' }],
            }),
            line: 'From the guide: Panes and floating windows › Float a pane.',
          },
        })}
      />
    )),
    surfaceStreaming: S(() => (
      <AnswerStage
        state={asked({
          phase: 'streaming',
          question: 'Which store should the runs use?',
          model: SMALL,
          text: 'Two ways to do it. Postgres can be queried; files need nothing to set',
          surface: modelSurface('choices', {
            ask: 'Which store should the runs use?',
            options: [
              { id: 'pg', label: 'Postgres', note: 'Queryable' },
              { id: 'files', label: 'Files', note: 'Nothing to set up' },
            ],
            default: 'pg',
          }),
        })}
      />
    )),
    surfaceWithAction: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'How do I start fresh on this?',
          model: SMALL,
          text: 'A new thread keeps it apart from this one.',
          surface: modelSurface('action', {
            title: 'Start a fresh thread',
            why: 'A new thread keeps this apart from the old one.',
            actions: [{ id: 'new', label: 'Start a new thread', action: 'new-thread' }],
          }),
        })}
      />
    )),
    surfacePrivateNoModel: S(() => (
      <AnswerStage
        state={asked({
          phase: 'done',
          question: 'spend by model this week',
          private: true,
          surface: viewSurface(true),
        })}
      />
    )),
    surfaceStill: S(() => (
      <Attr name="data-motion" value="still">
        <AnswerStage
          state={asked({ phase: 'done', question: 'spend by model this week', surface: viewSurface() })}
        />
      </Attr>
    )),
    chainPreview: S((c) => bar(c, { text: CHAIN_TEXT })),
    chainPaused: S(() => <RunStage steps={chainSteps()} friction={{ export: 'type' }} title="2 steps" />),
    commandHeld: S(() => (
      <RunStage
        steps={[{ kind: 'verb', text: 'Focus mode', id: 'focus', label: 'Focus mode' }]}
        friction={{ focus: 'hold' }}
        title="Focus mode"
      />
    )),
    triggerWord: S((c) => {
      const node = bar(c, { text: 'tt' });
      usePrefs.setState((s) => ({
        prefs: { ...s.prefs, keyboard: { ...s.prefs.keyboard, triggers: { tt: 'thread:thr_0' } } },
      }));
      return node;
    }),
  },
});
