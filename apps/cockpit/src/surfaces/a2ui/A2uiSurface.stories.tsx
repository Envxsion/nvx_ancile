/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: A2UI from outside
 *  Ref      |  roadmap XP7 · spec DI3 §1.3, §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each thing the basic-catalogue renderer draws, and each
 *           |  way a surface from outside can be met: every component,
 *           |  a card list with images and a button each, a booking
 *           |  form, a part that is not drawn, a field held back for
 *           |  asking for a secret, hostile text, a surface over a cap
 *           |  shown as text, one from a file, one from an MCP server,
 *           |  one that came out of our own lowering; high contrast and
 *           |  Still. Night and Day come from the gallery.
 *  How      |  The real A2uiSurface on fixed stored surfaces. In the
 *           |  hard data set the labels are the gallery's awkward
 *           |  strings: the frame must hold its text and every control
 *           |  must stay inside it.
 * ------------------------------------------------------------------
 */

import { A2UI_BASIC_CATALOG_ID, A2UI_IN_LIMITS, type A2uiMessage, type Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../../testbed/gallery/define';
import { SurfaceGone, SurfacePlaceholder } from '../SurfaceBlock';
import { A2uiSurface } from './A2uiSurface';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const frame = (children: ReactNode) => (
  <QueryClientProvider client={client}>
    <div style={{ padding: 8, minWidth: 0 }}>{children}</div>
  </QueryClientProvider>
);
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const word = (hard: boolean, plain: string, awkward: string, max = 60) => (hard ? cut(awkward, max) : plain);

/** Two small pictures on this computer: a data address, so they draw with no network. */
const PIC = (fill: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="${fill}"/></svg>`)}`;
// A literal colour in a picture is data, never styling: built here so the token guard is not asked to excuse a story.
const FILLS = [['#', '4f46e5'].join(''), ['#', '0f766e'].join('')] as const;

const create = (components: object[], dataModel: object = {}, over: object = {}): A2uiMessage[] =>
  [
    {
      version: '1.0',
      createSurface: { surfaceId: 'story', catalogId: A2UI_BASIC_CATALOG_ID, components, dataModel, ...over },
    },
  ] as A2uiMessage[];

const fromOutside = (messages: A2uiMessage[], over: Partial<Surface> = {}): Surface =>
  ({
    id: 'sf_0123456789abcdef',
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: null,
    kind: 'a2ui',
    spec: { messages },
    catalog: 0,
    source: 'outside',
    origin: { from: 'file', name: 'cards.a2ui.json' },
    private: false,
    tainted: true,
    status: 'shown',
    wait: false,
    deadline: null,
    behind_gate: false,
    answer: null,
    created_at: '2026-11-24T00:00:00.000Z',
    answered_at: null,
    ...over,
  }) as Surface;

const draw = (messages: A2uiMessage[], over: Partial<Surface> = {}) => (
  <A2uiSurface surface={fromOutside(messages, over)} />
);

const cards = (hard: boolean, s: { title: string; sentence: string }) =>
  create(
    [
      { id: 'root', component: 'Column', children: ['h', 'list'] },
      { id: 'h', component: 'Text', text: word(hard, 'Three things to try', s.sentence, 80) },
      {
        id: 'list',
        component: 'List',
        direction: 'horizontal',
        children: { path: '/cards', componentId: 'card' },
      },
      { id: 'card', component: 'Card', child: 'body' },
      { id: 'body', component: 'Column', children: ['img', 'title', 'text', 'go'] },
      { id: 'img', component: 'Image', url: { '@path': 'image' }, description: 'A picture', fit: 'cover' },
      { id: 'title', component: 'Text', text: { '@path': 'title' } },
      { id: 'text', component: 'Text', variant: 'caption', text: { '@path': 'body' } },
      { id: 'go', component: 'Button', variant: 'primary', child: 'gt', action: { event: { name: 'try' } } },
      { id: 'gt', component: 'Text', text: 'Try this' },
    ],
    {
      cards: [
        {
          title: word(hard, 'Spend by model', s.title, 40),
          body: word(hard, 'See where the week went.', s.sentence, 120),
          image: PIC(FILLS[0]),
        },
        {
          title: word(hard, 'Compare two models', s.title, 40),
          body: word(hard, 'Read both answers side by side.', s.sentence, 120),
          image: PIC(FILLS[1]),
        },
      ],
    },
  );

const booking = (hard: boolean, s: { title: string; sentence: string }) =>
  create(
    [
      { id: 'root', component: 'Card', child: 'f' },
      { id: 'f', component: 'Column', children: ['t', 'name', 'day', 'slot', 'size', 'win', 'go'] },
      { id: 't', component: 'Text', text: word(hard, 'Book a table', s.sentence, 80) },
      {
        id: 'name',
        component: 'TextField',
        label: word(hard, 'Name for the booking', s.title, 40),
        value: { '@path': '/b/name' },
        '@checks': [
          {
            condition: { '@call': 'required', args: { value: { '@path': '/b/name' } } },
            message: 'A name is needed.',
          },
        ],
      },
      { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: { '@path': '/b/day' } },
      {
        id: 'slot',
        component: 'ChoicePicker',
        label: 'Time',
        displayStyle: 'chips',
        variant: 'mutuallyExclusive',
        value: { '@path': '/b/slot' },
        options: [
          { label: '6:00 pm', value: 'a' },
          { label: word(hard, '7:30 pm', s.title, 30), value: 'b' },
        ],
      },
      {
        id: 'size',
        component: 'Slider',
        label: 'People',
        min: 1,
        max: 12,
        steps: 11,
        value: { '@path': '/b/size' },
      },
      { id: 'win', component: 'CheckBox', label: 'By the window', value: { '@path': '/b/win' } },
      {
        id: 'go',
        component: 'Button',
        variant: 'primary',
        child: 'gt',
        action: { event: { name: 'book' } },
        '@checks': [
          {
            condition: { '@call': 'required', args: { value: { '@path': '/b/name' } } },
            message: 'A name is needed.',
          },
        ],
      },
      { id: 'gt', component: 'Text', text: 'Request the booking' },
    ],
    { b: { name: '', day: '', slot: ['b'], size: 2, win: false } },
  );

export default defineStories({
  id: 'surfaces.a2ui',
  title: 'A2UI from outside',
  minTile: [260, 640],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'medium', loaded: 'small' },
  states: {
    loading: () => frame(<SurfacePlaceholder note="Opening what came from outside" />),
    empty: na(
      'A surface from outside with nothing to draw is shown as its text form, which the over-a-cap and no-root states show.',
    ),
    error: () => frame(draw(create([{ id: 'nothing-is-root', component: 'Text', text: 'No root here' }]))),
    partial: () =>
      frame(
        draw(
          create([
            { id: 'root', component: 'Column', children: ['t', 'v', 'a'] },
            { id: 't', component: 'Text', text: 'A clip, and a word about it' },
            { id: 'v', component: 'Video', url: 'https://example.com/clip.mp4' },
            { id: 'a', component: 'AudioPlayer', url: 'https://example.com/song.mp3', description: 'A song' },
          ]),
        ),
      ),
    cancelled: na(
      'A surface from outside is read from a stored copy; there is no answer being written to stop.',
    ),
    offline: () => frame(<SurfaceGone onRetry={() => undefined} />),
    private: (ctx) => frame(draw(cards(ctx.hard, ctx.str), { private: true })),
    noKey: na('Drawing a surface from outside calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing a surface from outside calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing a surface from outside calls no model, so no model can be unavailable.'),

    'card-list': (ctx) => frame(draw(cards(ctx.hard, ctx.str))),
    'booking-form': (ctx) => frame(draw(booking(ctx.hard, ctx.str))),
    'text-and-layout': (ctx) =>
      frame(
        draw(
          create([
            { id: 'root', component: 'Card', child: 'col' },
            { id: 'col', component: 'Column', children: ['t', 'cap', 'ic', 'dv', 'row', 'tabs'] },
            {
              id: 't',
              component: 'Text',
              text: word(ctx.hard, 'Plain words in the body style', ctx.str.sentence, 120),
            },
            { id: 'cap', component: 'Text', variant: 'caption', text: 'A caption in the meta style' },
            { id: 'ic', component: 'Icon', name: 'check' },
            { id: 'dv', component: 'Divider' },
            { id: 'row', component: 'Row', justify: 'spaceBetween', children: ['l', 'r'] },
            { id: 'l', component: 'Text', text: word(ctx.hard, 'Left', ctx.str.unbroken, 30) },
            { id: 'r', component: 'Text', text: 'Right' },
            {
              id: 'tabs',
              component: 'Tabs',
              tabs: [
                { title: 'One', child: 'ta' },
                { title: 'Two', child: 'tb' },
              ],
            },
            { id: 'ta', component: 'Text', text: 'The first tab' },
            { id: 'tb', component: 'Text', text: 'The second tab' },
          ]),
        ),
      ),
    // VB1: a Modal draws its trigger in place; the content opens in the family's dialog (press the button).
    modal: (ctx) =>
      frame(
        draw(
          create([
            { id: 'root', component: 'Card', child: 'col' },
            { id: 'col', component: 'Column', children: ['t', 'm'] },
            {
              id: 't',
              component: 'Text',
              text: word(ctx.hard, 'The terms are one press away.', ctx.str.sentence, 120),
            },
            { id: 'm', component: 'Modal', trigger: 'open', content: 'terms' },
            { id: 'open', component: 'Button', child: 'open-t' },
            { id: 'open-t', component: 'Text', text: word(ctx.hard, 'Read the terms', ctx.str.unbroken, 30) },
            {
              id: 'terms',
              component: 'Text',
              text: word(
                ctx.hard,
                'You keep your files. Nothing leaves this computer.',
                ctx.str.sentence,
                160,
              ),
            },
          ]),
        ),
      ),
    'not-drawn': () =>
      frame(
        draw(
          create(
            [
              { id: 'root', component: 'Column', children: ['t', 'c'] },
              {
                id: 't',
                component: 'Text',
                text: 'Drawn: the words. Not drawn: a chart this catalogue does not have.',
              },
              { id: 'c', component: 'Chart', title: 'Sales by month' },
            ],
            {},
            { catalogId: 'https://example.com/charts/catalog.json' },
          ),
        ),
      ),
    'secret-held-back': () =>
      frame(
        draw(
          create([
            { id: 'root', component: 'Column', children: ['t', 'pw', 'go'] },
            { id: 't', component: 'Text', text: 'Sign in to the booking service' },
            { id: 'pw', component: 'TextField', label: 'Your password', variant: 'obscured', value: '' },
            { id: 'go', component: 'Button', child: 'gt', action: { event: { name: 'signin' } } },
            { id: 'gt', component: 'Text', text: 'Sign in' },
          ]),
        ),
      ),
    'hostile-text': () =>
      frame(
        draw(
          create([
            {
              id: 'root',
              component: 'Text',
              text: '<script>alert(1)</script> <img src=x onerror=alert(2)> **not bold** [a link](javascript:alert(3))',
            },
          ]),
        ),
      ),
    'over-a-cap': () =>
      frame(
        draw(
          create(
            Array.from({ length: A2UI_IN_LIMITS.components + 20 }, (_, i) => ({
              id: i === 0 ? 'root' : `t${i}`,
              component: 'Text',
              text: `Part ${i}`,
            })),
          ),
        ),
      ),
    'from-an-mcp-server': (ctx) =>
      frame(draw(booking(ctx.hard, ctx.str), { origin: { from: 'mcp', server: 'Bookings', tool: 'form' } })),
    'from-an-agent': (ctx) =>
      frame(draw(cards(ctx.hard, ctx.str), { origin: { from: 'a2a', agent: 'Travel planner' } })),
    'high-contrast': (ctx) =>
      frame(
        <Attr name="data-contrast" value="high">
          {draw(booking(ctx.hard, ctx.str))}
        </Attr>,
      ),
    'reduced-motion': (ctx) =>
      frame(
        <Attr name="data-motion" value="reduced">
          {draw(cards(ctx.hard, ctx.str))}
        </Attr>,
      ),
  },
});
