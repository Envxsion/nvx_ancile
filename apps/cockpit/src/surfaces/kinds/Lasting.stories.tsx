/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the schedule and memory cards
 *  Ref      |  roadmap DI1, GU1 · DI3f
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each state a person will meet on a card that proposes
 *           |  something lasting: a schedule (ready, with a model and
 *           |  a notebook, being edited, tried once, created, taken
 *           |  back, removed in Automations, not now, after outside
 *           |  content, private, long words) and a line of memory
 *           |  (ready, edited, kept, already kept, a disagreement with
 *           |  a kept line, taken back, not now, learning off, after
 *           |  outside content, private, long words); high contrast.
 *           |  Night and Day come from the gallery, which draws every
 *           |  state in both.
 *  How      |  The real SurfaceHost on fixed stored surfaces, with a
 *           |  client that answers from the card the story holds (the
 *           |  host reads nothing from Core here). Edit and Try it
 *           |  once now are pressed on mount, through the real
 *           |  buttons, so those states are the real flow. In the hard
 *           |  data set the words are the gallery's awkward strings.
 * ------------------------------------------------------------------
 */

import type { AutomationTestRun, LastingCard, MemoryCard, ScheduleCard, Surface } from '@nvx/contracts';
import { type ReactNode, useEffect, useRef } from 'react';
import { defineStories, na } from '../../../testbed/gallery/define';
import type { Strings } from '../../../testbed/gallery/types';
import { ApiCallError } from '../../lib/api';
import type { LastingClient } from '../lasting/api';
import { SurfaceGone } from '../SurfaceBlock';
import { SurfaceHost } from '../SurfaceHost';

const ZONE = 'Australia/Melbourne';
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const word = (hard: boolean, plain: string, awkward: string, max = 60) => (hard ? cut(awkward, max) : plain);
const frame = (children: ReactNode) => <div style={{ padding: 8, minWidth: 0 }}>{children}</div>;

const stored = (
  kind: 'schedule' | 'memory',
  spec: Record<string, unknown>,
  over: Partial<Surface> = {},
): Surface => ({
  id: 'sf_0123456789abcdef',
  thread_id: 'thr_1',
  notebook_id: 'nb_1',
  run_id: 'run_1',
  kind,
  spec,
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

const TRIED: AutomationTestRun = {
  would_run: true,
  changed_nothing: true,
  sample: null,
  steps: [
    { ok: true, text: 'Starts every Monday at 09:00.' },
    { ok: true, text: 'Uses the notebook Pumps.' },
    { ok: true, text: 'Would ask the default model, which can cost money. Test run does not.' },
    { ok: true, text: 'Would put the answer in a new thread.' },
  ],
};

/** A client that answers from the card in hand: the story reads nothing from Core. */
function held(card: LastingCard, over: Partial<LastingClient> = {}): LastingClient {
  return {
    initial: card,
    card: async () => card,
    preview: async () => card as ScheduleCard,
    tryOnce: async () => TRIED,
    create: async () => card as ScheduleCard,
    scheduleUndo: async () => card as ScheduleCard,
    keep: async () => card as MemoryCard,
    choose: async () => card as MemoryCard,
    memoryUndo: async () => card as MemoryCard,
    decline: async () => card,
    ...over,
  };
}

/** Set an attribute on the page for as long as a state is drawn (high contrast). */
function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

/** Press a real button of the card once it is on screen, so a state that needs a press is the real flow. */
function Press({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const b = [...(box.current?.querySelectorAll('button') ?? [])].find((x) => x.textContent === label);
    b?.click();
  }, [label]);
  return <div ref={box}>{children}</div>;
}

const sched = (hard: boolean, s: Strings, over: Partial<ScheduleCard> = {}): ScheduleCard => ({
  kind: 'schedule',
  state: 'ready',
  title: word(hard, 'Weekly repo summary', s.title, 78),
  request: word(hard, 'Summarise what changed in my repos last week', s.paragraph, 590),
  when: {
    phrase: 'every Monday at 9 am',
    words: 'Every Monday at 9:00 am',
    zone: ZONE,
    next: ['2026-11-30T09:00:00+11:00', '2026-12-07T09:00:00+11:00', '2026-12-14T09:00:00+11:00'],
    problem: null,
  },
  cost: { usd: 0.0667, answers: 60, days: 30, model: null },
  notebook: { id: 'nb_1', title: word(hard, 'Pumps', s.person, 40) },
  model: null,
  automation: null,
  outside: false,
  private: false,
  ...over,
});

const made = (c: ScheduleCard): ScheduleCard => ({
  ...c,
  state: 'done',
  automation: {
    id: 'aut_1',
    title: c.title,
    words: 'Every Monday at 9:00 am',
    next: '2026-11-30T09:00:00+11:00',
    href: '/settings/extensions#automations',
  },
});

const mem = (hard: boolean, s: Strings, over: Partial<MemoryCard> = {}): MemoryCard => ({
  kind: 'memory',
  state: 'ready',
  line: word(hard, 'Uses pnpm, not npm', s.sentence, 390),
  why: word(hard, 'You said so while setting up the repo.', s.sentence, 290),
  target: word(hard, 'every notebook', s.person, 40),
  scope: 'everywhere',
  scope_note: null,
  conflict: null,
  kept: null,
  note: null,
  outside: false,
  private: false,
  ...over,
});

const spec = (kind: 'schedule' | 'memory', hard: boolean, s: Strings) =>
  kind === 'schedule'
    ? {
        request: word(hard, 'Summarise what changed in my repos last week', s.paragraph, 590),
        when: 'every Monday at 9 am',
      }
    : { line: word(hard, 'Uses pnpm, not npm', s.sentence, 390), scope: 'everywhere' };

const show = (
  kind: 'schedule' | 'memory',
  hard: boolean,
  s: Strings,
  card: LastingCard,
  over: Partial<Surface> = {},
) => <SurfaceHost surface={stored(kind, spec(kind, hard, s), over)} lasting={held(card)} />;

export default defineStories({
  id: 'surfaces.lasting',
  title: 'Schedule and memory cards',
  minTile: [260, 840],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: () =>
      frame(
        <SurfaceHost
          surface={stored('schedule', { request: 'Summarise the week', when: 'every Monday at 9 am' })}
          lasting={{
            ...held(sched(false, {} as Strings)),
            initial: undefined,
            card: () => new Promise<never>(() => undefined),
          }}
        />,
      ),
    empty: na(
      'A card proposes one thing: the checker refuses a proposal with nothing in it, so none is drawn empty.',
    ),
    error: () =>
      frame(
        <SurfaceHost
          surface={stored('memory', { line: 'Uses pnpm, not npm', scope: 'everywhere' })}
          lasting={{
            ...held(mem(false, {} as Strings)),
            initial: undefined,
            card: async () => {
              throw new Error('Core did not answer');
            },
          }}
        />,
      ),
    partial: (ctx) =>
      frame(
        show(
          'schedule',
          ctx.hard,
          ctx.str,
          sched(ctx.hard, ctx.str, { cost: { usd: null, answers: 0, days: 30, model: null } }),
        ),
      ),
    cancelled: na(
      'A card is read from a stored copy; stopping an answer leaves the block as it was written.',
    ),
    offline: () => frame(<SurfaceGone onRetry={() => undefined} />),
    private: (ctx) =>
      frame(
        show(
          'memory',
          ctx.hard,
          ctx.str,
          mem(ctx.hard, ctx.str, {
            private: true,
            target: 'Pumps',
            scope: 'notebook',
            scope_note: 'This notebook keeps its data on this computer, so the line stays in it.',
          }),
          { private: true },
        ),
      ),
    noKey: na('Drawing a card and pressing its buttons calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing a card calls no model, so it spends nothing; Try it once now asks none either.'),
    modelUnavailable: na('Drawing a card calls no model, so no model can be unavailable.'),

    'schedule-ready': (ctx) => frame(show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str))),
    'schedule-model-and-notebook': (ctx) =>
      frame(
        show(
          'schedule',
          ctx.hard,
          ctx.str,
          sched(ctx.hard, ctx.str, {
            model: word(ctx.hard, 'anthropic/claude-sonnet-5-5', ctx.str.model, 60),
          }),
        ),
      ),
    'schedule-editing': (ctx) =>
      frame(<Press label="Edit">{show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str))}</Press>),
    'schedule-time-unreadable': (ctx) =>
      frame(
        <Press label="Edit">
          {show(
            'schedule',
            ctx.hard,
            ctx.str,
            sched(ctx.hard, ctx.str, {
              when: {
                phrase: 'whenever',
                words: null,
                zone: ZONE,
                next: [],
                problem: 'when: "whenever" is not a time NVX Ancile reads. Try "weekdays at 9".',
              },
            }),
          )}
        </Press>,
      ),
    'schedule-tried-once': (ctx) =>
      frame(
        <Press label="Try it once now">
          {show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str))}
        </Press>,
      ),
    'schedule-harm-check-not-sure': (ctx) =>
      frame(
        <Press label="Create">
          <SurfaceHost
            surface={stored('schedule', spec('schedule', ctx.hard, ctx.str))}
            lasting={held(sched(ctx.hard, ctx.str), {
              create: async () => {
                throw new ApiCallError(409, {
                  error: {
                    code: 'safety.harm_intent_ask',
                    title: 'NVX Ancile is still not sure about this automation',
                    hint: 'It could not be checked. Save it anyway if it is what you mean, or change it.',
                    retryable: false,
                    trace_id: 'story',
                    attempts: [],
                    context: { service: 'core', purpose_given: false, can_confirm: true },
                  },
                } as never);
              },
            })}
          />
        </Press>,
      ),
    'schedule-created': (ctx) => frame(show('schedule', ctx.hard, ctx.str, made(sched(ctx.hard, ctx.str)))),
    'schedule-taken-back': (ctx) =>
      frame(show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str, { state: 'undone' }))),
    'schedule-removed-elsewhere': (ctx) =>
      frame(show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str, { state: 'removed' }))),
    'schedule-not-now': (ctx) =>
      frame(show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str, { state: 'declined' }))),
    'schedule-after-outside-content': (ctx) =>
      frame(
        show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str, { outside: true }), { tainted: true }),
      ),

    'memory-ready': (ctx) => frame(show('memory', ctx.hard, ctx.str, mem(ctx.hard, ctx.str))),
    'memory-editing': (ctx) =>
      frame(<Press label="Edit">{show('memory', ctx.hard, ctx.str, mem(ctx.hard, ctx.str))}</Press>),
    'memory-kept': (ctx) =>
      frame(
        show(
          'memory',
          ctx.hard,
          ctx.str,
          mem(ctx.hard, ctx.str, { state: 'done', kept: { commit: 'abc1234', path: 'USER.md' } }),
        ),
      ),
    'memory-already-kept': (ctx) =>
      frame(
        show(
          'memory',
          ctx.hard,
          ctx.str,
          mem(ctx.hard, ctx.str, {
            state: 'done',
            kept: { commit: null, path: 'USER.md' },
            note: 'Already in memory, so nothing new was written.',
          }),
        ),
      ),
    'memory-disagrees-with-a-kept-line': (ctx) =>
      frame(
        show(
          'memory',
          ctx.hard,
          ctx.str,
          mem(ctx.hard, ctx.str, {
            state: 'conflict',
            conflict: {
              old: word(ctx.hard, 'Uses British spelling.', ctx.str.sentence, 190),
              new: word(ctx.hard, 'Does not use British spelling.', ctx.str.sentence, 190),
            },
          }),
        ),
      ),
    'memory-taken-back': (ctx) =>
      frame(show('memory', ctx.hard, ctx.str, mem(ctx.hard, ctx.str, { state: 'undone' }))),
    'memory-not-now': (ctx) =>
      frame(show('memory', ctx.hard, ctx.str, mem(ctx.hard, ctx.str, { state: 'declined' }))),
    'memory-learning-off': (ctx) =>
      frame(
        show(
          'memory',
          ctx.hard,
          ctx.str,
          mem(ctx.hard, ctx.str, {
            note: 'Memory learning is off, so nothing was kept. Turn it on in Settings, Memory, then press Keep again.',
          }),
        ),
      ),
    'memory-after-outside-content': (ctx) =>
      frame(show('memory', ctx.hard, ctx.str, mem(ctx.hard, ctx.str, { outside: true }), { tainted: true })),
    'high-contrast': (ctx) =>
      frame(
        <Attr name="data-contrast" value="high">
          {show('schedule', ctx.hard, ctx.str, sched(ctx.hard, ctx.str))}
        </Attr>,
      ),
  },
});
