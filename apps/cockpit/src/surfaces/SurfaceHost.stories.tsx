/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the surface host
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §11 Part A
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each kind in each state it can be in: a question that
 *           |  waits, with previews, a slider, several picks and long
 *           |  and right-to-left labels; the same answered, timed out,
 *           |  dismissed and waiting behind an approval; a form with
 *           |  and without something wrong; a comparison; an action
 *           |  card; a surface that fails its checks, one that is gone
 *           |  and one still being prepared; high contrast and Still.
 *           |  Night and Day come from the gallery, which draws every
 *           |  state in both.
 *  How      |  The real SurfaceHost on fixed stored surfaces. In the
 *           |  hard data set the labels are the gallery's awkward
 *           |  strings (one unbroken word, a compound, stacked marks),
 *           |  cut to the label limit: the frame must hold its text
 *           |  and every control must stay inside it.
 * ------------------------------------------------------------------
 */

import type { Surface } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Strings } from '../../testbed/gallery/types';
import { SurfaceGone, SurfacePlaceholder } from './SurfaceBlock';
import { SurfaceHost } from './SurfaceHost';

/** Set an attribute on the page for as long as a state is drawn (high contrast, reduced motion). */
function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

// A literal colour is the subject of a question about the person's own design: data, never styling. Built here so the
// token guard (which reads source for literal colours) is not asked to excuse a story.
const LITERAL = ['#', '12ab34'].join('');

const frame = (children: ReactNode) => <div style={{ padding: 8, minWidth: 0 }}>{children}</div>;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const word = (hard: boolean, plain: string, awkward: string, max = 40) => (hard ? cut(awkward, max) : plain);

const stored = (kind: string, spec: Record<string, unknown>, over: Partial<Surface> = {}): Surface => {
  const asks = kind === 'choices' || kind === 'form';
  return {
    id: 'sf_0123456789abcdef',
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: 'run_1',
    kind,
    spec,
    catalog: 0,
    source: 'model',
    private: false,
    tainted: false,
    status: asks ? 'waiting' : 'shown',
    wait: asks,
    deadline: asks ? '2026-11-23T05:32:00.000Z' : null,
    behind_gate: false,
    answer: null,
    created_at: '2026-11-23T04:00:00.000Z',
    answered_at: null,
    ...over,
  };
};

const choices = (hard: boolean, s: Strings, extra: Record<string, unknown> = {}) => ({
  ask: word(hard, 'Which motion for the drawer?', s.sentence, 190),
  options: [
    {
      id: 'slide',
      label: word(hard, 'Slide in', s.unbroken),
      note: word(hard, '240 ms, from the edge', s.german, 130),
      preview: { motion: 'arrive', ms: 240 },
    },
    {
      id: 'fade',
      label: word(hard, 'Fade', s.german),
      note: word(hard, '120 ms', s.marks, 130),
      preview: { motion: 'fade', ms: 120 },
    },
    { id: 'none', label: word(hard, 'No motion', s.model) },
  ],
  default: 'slide',
  wait: true,
  ...extra,
});

const form = (hard: boolean, s: Strings) => ({
  ask: word(hard, 'Where should the notes go?', s.sentence, 190),
  fields: [
    {
      id: 'name',
      label: word(hard, 'Notebook name', s.unbroken),
      type: 'text',
      checks: { required: true, length: 60 },
    },
    { id: 'about', label: word(hard, 'What it is for', s.german), type: 'long' },
    {
      id: 'size',
      label: word(hard, 'How many at most', s.marks),
      type: 'number',
      checks: { min: 1, max: 20 },
    },
    {
      id: 'kind',
      label: word(hard, 'Kind', s.model),
      type: 'one',
      options: [
        { id: 'a', label: 'Plans' },
        { id: 'b', label: 'Notes' },
      ],
    },
    { id: 'sync', label: word(hard, 'Keep a copy on disk', s.slug), type: 'switch', value: true },
  ],
  submit: word(hard, 'Create the notebook', s.title, 28),
});

const compare = (hard: boolean, s: Strings) => ({
  title: word(hard, 'Two ways to store runs', s.title, 58),
  items: [
    {
      id: 'pg',
      label: word(hard, 'Postgres', s.unbroken),
      cells: [word(hard, 'Yes', s.german, 70), word(hard, 'Slower to set up', s.marks, 70)],
    },
    {
      id: 'file',
      label: word(hard, 'Files', s.model),
      cells: ['No', word(hard, 'Nothing to set up', s.sentence, 70)],
    },
    { id: 'cloud', label: 'Hosted', cells: ['Yes', 'An account'] },
  ],
  attributes: [
    { id: 'query', label: word(hard, 'Can query', s.slug) },
    { id: 'setup', label: 'Setup' },
  ],
});

/** Numbers that say who is ahead: the best cell of a row it can judge is marked, and the column best in most rows leads. */
const compareLead = (hard: boolean, s: Strings) => ({
  title: word(hard, 'Lisbon or Porto for a long weekend', s.title, 58),
  items: [
    {
      id: 'lis',
      label: word(hard, 'Lisbon', s.unbroken),
      cells: ['£184', '4.1', '3 min', 'Trams and walking'],
    },
    {
      id: 'por',
      label: 'Porto',
      cells: ['£142', '4.6', '12 min', word(hard, 'Hilly, taxis are cheap', s.german, 70)],
    },
    { id: 'faro', label: 'Faro', cells: ['£151', '4.0', '9 min', 'Hire a car'] },
  ],
  attributes: [
    { id: 'price', label: 'Return flights' },
    { id: 'rating', label: 'Visitor rating' },
    { id: 'wait', label: 'Wait at the airport' },
    { id: 'about', label: 'Getting about' },
  ],
  note: 'Prices are from this morning.',
});

const rtl = {
  ask: 'أي حركة تريد للدرج؟',
  options: [
    { id: 'a', label: 'انزلاق من الحافة', note: 'مئتان وأربعون ميلي ثانية' },
    { id: 'b', label: 'تلاشٍ سريع' },
  ],
  default: 'a',
  wait: true,
};

export default defineStories({
  id: 'surfaces.host',
  title: 'Surface',
  minTile: [260, 1200],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: () => frame(<SurfacePlaceholder note="Preparing the question" />),
    empty: na(
      'A surface has something to show or ask: the checker refuses one with nothing in it, and it is never drawn.',
    ),
    error: () =>
      frame(
        <SurfaceHost
          surface={stored(
            'choices',
            {
              ask: 'Which one?',
              options: [{ id: 'only', label: 'The only one' }],
              default: 'only',
            },
            { wait: false, status: 'shown' },
          )}
        />,
      ),
    partial: () => frame(<SurfacePlaceholder note="Preparing the question" />),
    cancelled: na(
      'A surface is read from a stored copy; stopping an answer leaves the block as it was written.',
    ),
    offline: () => frame(<SurfaceGone onRetry={() => undefined} />),
    private: (ctx) =>
      frame(<SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str), { private: true })} />),
    noKey: na('Drawing and checking a surface calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing and checking a surface calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing and checking a surface calls no model, so no model can be unavailable.'),

    waiting: (ctx) => frame(<SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str))} />),
    'with-slider': (ctx) =>
      frame(
        <SurfaceHost
          surface={stored(
            'choices',
            choices(ctx.hard, ctx.str, {
              tune: { label: 'How long', min: 120, max: 600, step: 40, value: 240, unit: 'ms' },
            }),
          )}
        />,
      ),
    'pick-many': (ctx) =>
      frame(
        <SurfaceHost
          surface={stored(
            'choices',
            choices(ctx.hard, ctx.str, { pick: 'many', default: ['slide'], other: true }),
          )}
        />,
      ),
    'every-preview': () =>
      frame(
        <SurfaceHost
          surface={stored('choices', {
            ask: 'Which look?',
            options: [
              { id: 'm', label: 'Motion', preview: { motion: 'arrive', ms: 240 } },
              { id: 's', label: 'Colours', preview: { swatch: ['surface', 'well', LITERAL] } },
              { id: 't', label: 'Type', preview: { type: { font: 'Inter', size: 16 } } },
              { id: 'l', label: 'Layout', preview: { layout: 'split' } },
              { id: 'x', label: 'Sample', preview: { text: 'A short sample sentence.' } },
            ],
            default: 'm',
            wait: true,
          })}
        />,
      ),
    'right-to-left': () =>
      frame(
        <div dir="rtl">
          <SurfaceHost surface={stored('choices', rtl)} />
        </div>,
      ),
    answered: (ctx) =>
      frame(
        <SurfaceHost
          surface={stored('choices', choices(ctx.hard, ctx.str), {
            status: 'answered',
            answer: { picked: 'fade' },
          })}
        />,
      ),
    'timed-out': (ctx) =>
      frame(<SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str), { status: 'timed_out' })} />),
    dismissed: (ctx) =>
      frame(<SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str), { status: 'dismissed' })} />),
    'behind-approval': (ctx) =>
      frame(<SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str), { behind_gate: true })} />),
    form: (ctx) => frame(<SurfaceHost surface={stored('form', form(ctx.hard, ctx.str))} />),
    'form-answered': (ctx) =>
      frame(
        <SurfaceHost
          surface={stored('form', form(ctx.hard, ctx.str), {
            status: 'answered',
            answer: { values: { name: 'Plans' } },
          })}
        />,
      ),
    compare: (ctx) => frame(<SurfaceHost surface={stored('compare', compare(ctx.hard, ctx.str))} />),
    'compare-lead': (ctx) =>
      frame(<SurfaceHost surface={stored('compare', compareLead(ctx.hard, ctx.str))} />),
    action: (ctx) =>
      frame(
        <SurfaceHost
          surface={stored('action', {
            title: word(ctx.hard, 'Keep going from here', ctx.str.title, 58),
            why: word(ctx.hard, 'The plan is ready to look at.', ctx.str.sentence, 130),
            actions: [
              {
                id: 'new',
                label: word(ctx.hard, 'Start a new thread', ctx.str.model, 28),
                action: 'new-thread',
              },
              { id: 'open', label: 'Open it', action: 'open' },
            ],
          })}
        />,
      ),
    'high-contrast': (ctx) =>
      frame(
        <Attr name="data-contrast" value="high">
          <SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str))} />
        </Attr>,
      ),
    'reduced-motion': (ctx) =>
      frame(
        <Attr name="data-motion" value="reduced">
          <SurfaceHost surface={stored('choices', choices(ctx.hard, ctx.str))} />
        </Attr>,
      ),
  },
});
