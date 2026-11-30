/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the plan surface
 *  Ref      |  roadmap DI1, GU1 (DI3e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state a plan is in: the steps not started, one in
 *           |  progress with files under it, steps done, skipped by
 *           |  the person, failed with the run's own line; a plan
 *           |  that finished (folded to one line), one the person
 *           |  stopped, one the run left, one a newer plan replaced;
 *           |  twelve steps, long and unbroken words, right-to-left
 *           |  text, high contrast and Still.
 *  How      |  The real SurfaceHost on a stored plan, with the live
 *           |  state seeded (nothing is read from Core). Night and Day
 *           |  come from the gallery.
 * ------------------------------------------------------------------
 */

import type { PlanLive, PlanLiveStep, Surface } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na, never } from '../../../testbed/gallery/define';
import type { Strings } from '../../../testbed/gallery/types';
import { LiveSeed } from '../live';
import { SurfaceHost } from '../SurfaceHost';

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const word = (hard: boolean, plain: string, awkward: string, max = 60) => (hard ? cut(awkward, max) : plain);

const TITLES = [
  'Find every use of the date helpers',
  'Write the new dates module',
  'Move the helpers across',
  'Update the imports',
  'Run the tests',
];

const spec = (hard: boolean, s: Strings, n = 5) => ({
  goal: word(hard, 'Move the date helpers into one module', s.title, 98),
  steps: Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    title: word(hard, TITLES[i] ?? `Step number ${i + 1}`, i % 2 ? s.unbroken : s.german),
    ...(i === 1 && { note: word(hard, 'keep the old names exported for now', s.sentence, 138) }),
  })),
});

const stored = (planSpec: Record<string, unknown>): Surface => ({
  id: 'sf_0123456789abcdef',
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'plan',
  spec: planSpec,
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-24T04:00:00.000Z',
  answered_at: null,
});

type Mark = PlanLiveStep['state'] | [PlanLiveStep['state'], Partial<PlanLiveStep>];
const live = (marks: Mark[], over: Partial<PlanLive> = {}, canSkip = true): PlanLive => {
  const steps: PlanLiveStep[] = marks.map((m, i) => {
    const [state, extra] = Array.isArray(m) ? m : [m, {}];
    return { id: `s${i + 1}`, state, note: null, by: 'model', files: [], files_more: 0, ...extra };
  });
  const working = (over.state ?? 'working') === 'working';
  return {
    surface_id: 'sf_0123456789abcdef',
    run_id: 'run_1',
    rev: 3,
    state: 'working',
    steps,
    can_skip: working && canSkip ? steps.filter((s) => s.state === 'waiting').map((s) => s.id) : [],
    can_stop: working,
    stopped_at: null,
    ...over,
  };
};

const show = (planSpec: Record<string, unknown>, l: PlanLive) => (
  <div style={{ padding: 8, minWidth: 0 }}>
    <LiveSeed.Provider value={l}>
      <SurfaceHost surface={stored(planSpec)} />
    </LiveSeed.Provider>
  </div>
);

export default defineStories({
  id: 'surfaces.plan',
  title: 'Surface: plan',
  minTile: [260, 720],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: (ctx) => {
      // The live state is asked for and has not come back yet.
      ctx.api('GET', '/surfaces/sf_0123456789abcdef/live', never);
      return (
        <div style={{ padding: 8, minWidth: 0 }}>
          <SurfaceHost surface={stored(spec(ctx.hard, ctx.str))} />
        </div>
      );
    },
    empty: na(
      'A plan has at least two steps: the checker refuses one with fewer, so it is never drawn empty.',
    ),
    error: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live([
          'done',
          ['failed', { note: 'The tests broke in dates.test.ts.' }],
          'waiting',
          'waiting',
          'waiting',
        ]),
      ),
    partial: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live([
          'done',
          ['doing', { files: ['src/dates.ts', 'src/dates.test.ts'] }],
          'waiting',
          'waiting',
          'waiting',
        ]),
      ),
    cancelled: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', ['doing', { files: ['src/dates.ts'] }], 'waiting', 'waiting', 'waiting'], {
          state: 'stopped',
          stopped_at: 's2',
        }),
      ),
    offline: (ctx) => {
      // The request for the live state fails: the card shows what it was given.
      ctx.api('GET', '/surfaces/sf_0123456789abcdef/live', { error: { code: 'offline' } }, 503);
      return (
        <div style={{ padding: 8, minWidth: 0 }}>
          <SurfaceHost surface={stored(spec(ctx.hard, ctx.str))} />
        </div>
      );
    },
    private: (ctx) => (
      <div style={{ padding: 8, minWidth: 0 }}>
        <LiveSeed.Provider value={live(['done', 'doing', 'waiting', 'waiting', 'waiting'])}>
          <SurfaceHost surface={{ ...stored(spec(ctx.hard, ctx.str)), private: true }} />
        </LiveSeed.Provider>
      </div>
    ),
    noKey: na('Drawing a plan calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing a plan calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing a plan calls no model, so no model can be unavailable.'),

    'not-started': (ctx) =>
      show(spec(ctx.hard, ctx.str), live(['waiting', 'waiting', 'waiting', 'waiting', 'waiting'])),
    working: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live([
          'done',
          ['done', { files: ['src/dates.ts'] }],
          ['doing', { files: ['src/index.ts', 'src/format.ts', 'src/parse.ts'] }],
          'waiting',
          'waiting',
        ]),
      ),
    'many-files': (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live([
          'done',
          [
            'doing',
            { files: Array.from({ length: 12 }, (_, i) => `src/helpers/file-${i + 1}.ts`), files_more: 5 },
          ],
          'waiting',
          'waiting',
          'waiting',
        ]),
      ),
    'skipped-by-you': (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', 'doing', ['skipped', { by: 'person' }], 'waiting', 'waiting']),
      ),
    'failed-step': (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', 'done', ['failed', { note: 'Two imports could not be found.' }], 'waiting', 'waiting']),
      ),
    finished: (ctx) =>
      show(spec(ctx.hard, ctx.str), live(['done', 'done', 'done', 'done', 'done'], { state: 'finished' })),
    'finished-with-skip': (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', 'done', ['skipped', { by: 'person' }], 'done', 'done'], { state: 'finished' }),
      ),
    stopped: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', ['doing', { files: ['src/dates.ts'] }], 'waiting', 'waiting', 'waiting'], {
          state: 'stopped',
          stopped_at: 's2',
        }),
      ),
    abandoned: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', 'done', ['doing', { files: ['src/index.ts'] }], 'waiting', 'waiting'], {
          state: 'abandoned',
        }),
      ),
    replaced: (ctx) =>
      show(
        spec(ctx.hard, ctx.str),
        live(['done', 'done', 'waiting', 'waiting', 'waiting'], { state: 'replaced' }),
      ),
    'twelve-steps': (ctx) =>
      show(
        spec(ctx.hard, ctx.str, 12),
        live(['done', 'done', 'done', 'done', ['doing', { files: ['a.ts'] }], ...Array(7).fill('waiting')]),
      ),
    'right-to-left': () => (
      <div dir="rtl">
        {show(
          {
            goal: 'نقل دوال التاريخ إلى وحدة واحدة',
            steps: [
              { id: 's1', title: 'البحث عن كل استخدام' },
              { id: 's2', title: 'كتابة الوحدة الجديدة' },
              { id: 's3', title: 'تحديث الاستيراد' },
            ],
          },
          live(['done', ['doing', { files: ['src/dates.ts'] }], 'waiting']),
        )}
      </div>
    ),
    'high-contrast': (ctx) => (
      <Attr name="data-contrast" value="high">
        {show(
          spec(ctx.hard, ctx.str),
          live(['done', ['doing', { files: ['src/dates.ts'] }], 'waiting', 'waiting', 'waiting']),
        )}
      </Attr>
    ),
    'reduced-motion': (ctx) => (
      <Attr name="data-motion" value="reduced">
        {show(
          spec(ctx.hard, ctx.str),
          live(['done', ['doing', { files: ['src/dates.ts'] }], 'waiting', 'waiting', 'waiting']),
        )}
      </Attr>
    ),
  },
});
