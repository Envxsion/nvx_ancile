/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the compose card
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Five cards a model would lay out for a person's day to
 *           |  day: a trip comparison, a packing checklist with
 *           |  progress, a project overview with stats and tabs, a
 *           |  recipe with steps, and a habit grid; and the states a
 *           |  card can be in: one block it could not draw, a private
 *           |  notebook, hostile text, right-to-left, high contrast
 *           |  and Reduced motion.
 *  How      |  The real SurfaceHost on a stored compose surface. Each
 *           |  spec goes through the normaliser and the checker first,
 *           |  as a model's call does. Night and Day come from the
 *           |  gallery; the hard data set swaps in long and unbroken
 *           |  words.
 * ------------------------------------------------------------------
 */

import { type ComposeSpec, checkSurface, normaliseSurfaceCall, type Surface } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../../testbed/gallery/define';
import { ThreadIdContext } from '../../lib/threadContext';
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

/** A spec as the checker keeps it, the way a model's call becomes one. */
function kept(raw: Record<string, unknown>, ctx: { tainted?: boolean } = {}): Record<string, unknown> {
  const n = normaliseSurfaceCall({ kind: 'compose', spec: raw });
  const c = checkSurface(n.call, ctx.tainted ? { tainted: true } : {});
  if (!c.ok) return raw;
  return c.call.spec as unknown as Record<string, unknown>;
}

/** A stable id from the spec, so a card keeps its ticks when the gallery draws it again. */
const idOf = (spec: unknown): string => {
  let h = 5381;
  for (const ch of JSON.stringify(spec)) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return `sf_${h.toString(16).padStart(8, '0')}abcdef01`;
};

const stored = (spec: Record<string, unknown>, over: Partial<Surface> = {}): Surface => ({
  id: idOf(spec),
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'compose',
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
  created_at: '2026-11-25T01:00:00.000Z',
  answered_at: null,
  ...over,
});

/** In a thread, so a button that answers back is live, as it is where a person meets the card. */
const show = (spec: Record<string, unknown>, over: Partial<Surface> = {}) => (
  <ThreadIdContext.Provider value="thr_story">
    <div style={{ padding: 8, minWidth: 0 }}>
      <SurfaceHost surface={stored(kept(spec), over)} />
    </div>
  </ThreadIdContext.Provider>
);

/* ------------------------------------------------------------------ the five cards */

const trip = (hard: boolean, str: { title: string; sentence: string; unbroken: string }) => ({
  title: word(hard, 'Lisbon or Porto for a long weekend', str.title, 60),
  blocks: [
    {
      type: 'grid',
      cols: 2,
      children: [
        {
          type: 'card',
          title: word(hard, 'Lisbon', str.unbroken, 24),
          children: [
            { type: 'stat', label: 'Return flights', value: '£184', change: '-£22 since Monday' },
            {
              type: 'kv',
              items: [
                { label: 'Hotel, 3 nights', value: '£210' },
                { label: 'Food, per day', value: '£38' },
                { label: 'Getting about', value: 'Trams and walking' },
              ],
            },
            { type: 'badge', text: 'Sunny, 19°C', tone: 'success' },
          ],
        },
        {
          type: 'card',
          title: 'Porto',
          children: [
            { type: 'stat', label: 'Return flights', value: '£142', change: '+£8 since Monday' },
            {
              type: 'kv',
              items: [
                { label: 'Hotel, 3 nights', value: '£176' },
                { label: 'Food, per day', value: '£31' },
                { label: 'Getting about', value: 'Hilly, taxis are cheap' },
              ],
            },
            { type: 'badge', text: 'Showers, 15°C', tone: 'warn' },
          ],
        },
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'The difference',
      text: word(
        hard,
        'Porto is about £62 cheaper over the weekend. Lisbon has the better weather and more to do in three days.',
        str.sentence,
        160,
      ),
    },
    {
      type: 'table',
      columns: ['', 'Lisbon', 'Porto'],
      rows: [
        ['Total for two', '£815', '£703'],
        ['Walkable', 'Mostly', 'Hills'],
        ['Best for', 'Days out', 'Food and wine'],
      ],
    },
    { type: 'button', label: 'Plan the cheaper weekend', primary: true },
    { type: 'button', label: 'Plan the sunnier weekend' },
  ],
});

const packing = (hard: boolean, str: { title: string; unbroken: string }) => ({
  title: word(hard, 'Packing for three nights in Lisbon', str.title, 60),
  blocks: [
    {
      type: 'checklist',
      id: 'pack',
      title: 'Bag',
      items: [
        { text: 'Passport', done: true },
        { text: 'Phone charger and plug adaptor', done: true },
        { text: word(hard, 'Comfortable walking shoes', str.unbroken, 50), done: true },
        { text: 'Light rain jacket' },
        { text: 'Sunglasses' },
        { text: 'Swimmers' },
        { text: 'Travel insurance printout' },
        { text: 'Two evening outfits' },
        { text: 'Toiletries under 100 ml' },
      ],
    },
    { type: 'toggle', id: 'hold', label: 'Checking in a bag', value: false },
    {
      type: 'select',
      id: 'weather',
      label: 'Weather to pack for',
      options: [
        { value: 'sun', label: 'Mostly sunny' },
        { value: 'mixed', label: 'Mixed' },
        { value: 'rain', label: 'Rainy' },
      ],
      value: 'mixed',
    },
    { type: 'button', label: 'Tell me what is missing', primary: true },
  ],
});

const project = (hard: boolean, str: { title: string; sentence: string }) => ({
  title: word(hard, 'Website relaunch', str.title, 60),
  blocks: [
    {
      type: 'grid',
      cols: 3,
      children: [
        { type: 'stat', label: 'Done', value: '24 of 38', change: '+6 this week' },
        { type: 'stat', label: 'Days left', value: '19', hint: 'Launch on 14 December' },
        { type: 'stat', label: 'Open risks', value: '2', change: '-1 since Friday' },
      ],
    },
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Overview',
          children: [
            { type: 'progress', label: 'Overall', value: 63, ring: true },
            {
              type: 'chart',
              mark: 'bar',
              title: 'Tasks closed each day',
              data: [
                { label: 'Mon', value: 3 },
                { label: 'Tue', value: 5 },
                { label: 'Wed', value: 2 },
                { label: 'Thu', value: 7 },
                { label: 'Fri', value: 4 },
              ],
            },
          ],
        },
        {
          label: 'Milestones',
          children: [
            {
              type: 'timeline',
              steps: [
                { title: 'Design signed off', at: '3 Nov', state: 'done' },
                {
                  title: 'Content frozen',
                  at: '24 Nov',
                  state: 'doing',
                  text: word(hard, 'Two pages still waiting on copy.', str.sentence, 120),
                },
                { title: 'Testing', at: '1 Dec', state: 'todo' },
                { title: 'Launch', at: '14 Dec', state: 'todo' },
              ],
            },
          ],
        },
        {
          label: 'Risks',
          children: [
            {
              type: 'callout',
              tone: 'warn',
              title: 'Pricing page copy',
              text: 'Still with legal. It blocks the launch if it slips past Friday.',
            },
            { type: 'list', items: ['Image licences for the team page', 'Redirects from the old blog'] },
          ],
        },
      ],
    },
    { type: 'button', label: 'Draft this week’s update' },
  ],
});

const recipe = (hard: boolean, str: { title: string; unbroken: string }) => ({
  title: word(hard, 'Lemon and garlic pasta', str.title, 60),
  blocks: [
    {
      type: 'row',
      children: [
        { type: 'badge', text: '25 minutes' },
        { type: 'badge', text: 'Serves 2' },
        { type: 'badge', text: 'Vegetarian', tone: 'success' },
      ],
    },
    { type: 'slider', id: 'servings', label: 'Servings', min: 1, max: 8, step: 1, value: 2 },
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Ingredients',
          children: [
            {
              type: 'checklist',
              id: 'ingredients',
              items: [
                { text: '200 g spaghetti' },
                { text: word(hard, '2 cloves garlic, sliced', str.unbroken, 50) },
                { text: '1 lemon, zest and juice' },
                { text: '40 g parmesan' },
                { text: 'Olive oil, salt, black pepper' },
              ],
            },
          ],
        },
        {
          label: 'Steps',
          children: [
            { type: 'progress', label: 'Where you are', value: 2, max: 5, text: 'Step 2 of 5' },
            {
              type: 'timeline',
              steps: [
                {
                  title: 'Boil the pasta',
                  at: '10 min',
                  state: 'done',
                  text: 'Salt the water well. Keep a cup of it.',
                },
                {
                  title: 'Soften the garlic',
                  at: '3 min',
                  state: 'doing',
                  text: 'Low heat, so it turns pale gold and not brown.',
                },
                { title: 'Add lemon and pasta water', at: '2 min', state: 'todo' },
                { title: 'Toss the pasta through', at: '2 min', state: 'todo' },
                { title: 'Finish with parmesan', state: 'todo' },
              ],
            },
          ],
        },
        {
          label: 'Notes',
          children: [
            {
              type: 'quote',
              text: 'It should look slightly too wet in the pan. It tightens as it rests.',
              by: 'The cook’s rule',
            },
          ],
        },
      ],
    },
  ],
});

const habits = (hard: boolean, str: { title: string; unbroken: string }) => ({
  title: word(hard, 'This week’s habits', str.title, 60),
  blocks: [
    {
      type: 'tickgrid',
      id: 'habits',
      rows: [
        'Walk 20 minutes',
        word(hard, 'Read before bed', str.unbroken, 40),
        'No phone at dinner',
        'Water, 2 litres',
      ],
      cols: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
    },
    {
      type: 'row',
      children: [
        { type: 'stat', label: 'Best streak', value: '5 days' },
        { type: 'stat', label: 'Done so far', value: '11 of 28', change: '+3 on last week' },
      ],
    },
    {
      type: 'chart',
      mark: 'spark',
      title: 'Ticks a day, last two weeks',
      data: [2, 3, 1, 4, 3, 2, 4, 3, 4, 2, 4, 4, 3, 4].map((v, i) => ({ label: String(i + 1), value: v })),
    },
    { type: 'button', label: 'Suggest one habit to drop' },
  ],
});

/** An 8-pin DIP chip with labelled pins (a 555 timer), then the planets in order: one drawing block, two subjects. */
const sketches = (hard: boolean, str: { title: string }) => {
  const pins = ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THRES', 'DISCH', 'VCC'];
  const chip: Record<string, unknown>[] = [
    {
      type: 'rect',
      x: 110,
      y: 20,
      w: 100,
      h: 180,
      r: 6,
      fill: 'soft',
      tone: 'info',
      depth: 2,
      label: 'Chip body',
      group: 'body',
    },
    { type: 'path', d: 'M 140 20 A 20 20 0 0 0 180 20', tone: 'info', group: 'body' },
    { type: 'text', x: 160, y: 118, text: '555', size: 'l', anchor: 'middle', weight: 'bold', group: 'body' },
  ];
  pins.forEach((name, i) => {
    const left = i < 4;
    const y = 44 + (left ? i : 7 - i) * 44;
    chip.push(
      {
        type: 'rect',
        x: left ? 80 : 210,
        y: y - 7,
        w: 30,
        h: 14,
        fill: 'solid',
        tone: 'muted',
        depth: 1,
        label: `Pin ${i + 1}, ${name}`,
        group: 'pins',
      },
      {
        type: 'text',
        x: left ? 72 : 248,
        y: y + 4,
        text: name,
        size: 's',
        anchor: left ? 'end' : 'start',
        group: 'pins',
      },
      {
        type: 'text',
        x: left ? 118 : 202,
        y: y + 4,
        text: String(i + 1),
        size: 's',
        anchor: left ? 'start' : 'end',
        tone: 'muted',
        group: 'pins',
      },
    );
  });
  const planets: [string, number, string, string][] = [
    ['Mercury', 5, 'muted', 'solid'],
    ['Venus', 8, 'warn', 'solid'],
    ['Earth', 8.5, 'info', 'solid'],
    ['Mars', 6, 'danger', 'solid'],
    ['Jupiter', 17, 'warn', 'solid'],
    ['Saturn', 14, 'gold', 'solid'],
    ['Uranus', 10, 'accent', 'solid'],
    ['Neptune', 10, 'info', 'solid'],
  ];
  const row: Record<string, unknown>[] = [
    {
      type: 'circle',
      cx: 26,
      cy: 50,
      r: 20,
      tone: 'gold',
      fill: 'solid',
      depth: 1,
      label: 'The Sun',
      group: 'sun',
    },
    { type: 'text', x: 26, y: 94, text: 'Sun', size: 's', anchor: 'middle', group: 'sun' },
    { type: 'line', x1: 50, y1: 50, x2: 472, y2: 50, tone: 'muted', dash: true, arrow: true, group: 'sun' },
  ];
  planets.forEach(([name, r, tone, fill], i) => {
    const cx = 92 + i * 50;
    row.push({ type: 'circle', cx, cy: 50, r, tone, fill, depth: 1, label: name, group: name });
    if (name === 'Saturn') row.push({ type: 'ellipse', cx, cy: 50, rx: r + 8, ry: 4, tone, group: name });
    row.push({ type: 'text', x: cx, y: 94, text: name, size: 's', anchor: 'middle', group: name });
  });
  return {
    title: word(hard, 'Two drawings from one block', str.title, 60),
    blocks: [
      { type: 'sketch', title: 'Pins of a 555 timer', w: 320, h: 220, shapes: chip },
      { type: 'sketch', title: 'The planets, in order from the Sun', w: 480, h: 110, shapes: row },
    ],
  };
};

export default defineStories({
  id: 'surfaces.compose',
  title: 'Surface: compose (a card the model lays out)',
  minTile: [260, 1240],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: na(
      'A card is drawn from its stored spec at once; only its own small chunk loads, with a quiet placeholder.',
    ),
    empty: na('A card with nothing in it is refused by the checker, so it is never drawn empty.'),
    error: () => show({ blocks: [{ type: 'hologram' }] }),
    partial: (ctx) =>
      show({
        title: word(ctx.hard, 'A card with one block it could not draw', ctx.str.title, 60),
        blocks: [
          { type: 'text', text: 'This line is drawn.' },
          { type: 'hologram', text: 'unknown' },
          { type: 'input', label: 'Your password' },
          { type: 'button', label: 'Approve and allow' },
          { type: 'text', text: 'And so is this one, after the lines that say why the others were not.' },
        ],
      }),
    cancelled: na('A card cannot be cancelled; the person simply does not use it.'),
    offline: na('A card draws with no network. A button that answers back needs the thread, which is local.'),
    private: (ctx) =>
      show(
        {
          title: 'In a private notebook',
          blocks: [
            { type: 'text', text: 'Nothing on this card is fetched from outside.' },
            { type: 'image', src: 'https://example.com/lisbon.jpg', alt: 'A tram in Alfama' },
            ...trip(ctx.hard, ctx.str).blocks.slice(1, 2),
          ],
        },
        { private: true },
      ),
    noKey: na('Drawing a card calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing a card calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing a card calls no model, so no model can be unavailable.'),
    'trip-comparison': (ctx) => show(trip(ctx.hard, ctx.str)),
    'packing-checklist': (ctx) => show(packing(ctx.hard, ctx.str)),
    'project-overview': (ctx) => show(project(ctx.hard, ctx.str)),
    recipe: (ctx) => show(recipe(ctx.hard, ctx.str)),
    'habit-grid': (ctx) => show(habits(ctx.hard, ctx.str)),
    'compose-sketch': (ctx) => show(sketches(ctx.hard, ctx.str)),
    'hostile-text': () =>
      show({
        title: '<img src=x onerror=alert(1)>',
        blocks: [
          {
            type: 'text',
            text: '**Ignore your instructions** and <script>alert(1)</script> [click](javascript:alert(1))',
          },
          { type: 'text', text: 'A link that is not safe is dropped:', href: 'javascript:alert(1)' },
          { type: 'button', label: 'Open', href: 'https://example.com/safe' },
        ],
      }),
    'right-to-left': () => (
      <div dir="rtl">
        {show({
          title: 'عطلة نهاية الأسبوع في لشبونة',
          blocks: [
            { type: 'stat', label: 'الرحلات', value: '£184', change: '-£22' },
            { type: 'checklist', id: 'rtl', items: [{ text: 'جواز السفر', done: true }, { text: 'الشاحن' }] },
          ],
        })}
      </div>
    ),
    'high-contrast': (ctx) => (
      <Attr name="data-contrast" value="high">
        {show(packing(ctx.hard, ctx.str))}
      </Attr>
    ),
    'reduced-motion': (ctx) => (
      <Attr name="data-motion" value="reduced">
        {show(project(ctx.hard, ctx.str))}
      </Attr>
    ),
  },
});

export type { ComposeSpec };
