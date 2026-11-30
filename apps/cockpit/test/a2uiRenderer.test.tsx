// biome-ignore-all lint/suspicious/noExplicitAny: A2UI messages are written as plain JSON in these tests
/**
 * XP7a items 2 and 4: A2UI from outside is drawn by a small renderer of ours (Aperture, not A2UI's), in the
 * surface frame, marked as from outside. The pinned conformance cases run through the processor; each basic
 * component is drawn; what is not drawn is shown as text with one line; the caps send a surface to its text
 * form; hostile text stays text; a `javascript:` link and an image address are never followed by the surface; a
 * button reports only the action event it names, and nothing runs here.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { A2UI_BASIC_CATALOG_ID, A2UI_IN_LIMITS, type A2uiMessage, type Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { A2uiSurface, type SendAction } from '../src/surfaces/a2ui/A2uiSurface';
import { SurfaceProcessor } from '../src/surfaces/processor';

afterEach(cleanup);

const file = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const create = (components: object[], dataModel: object = {}, over: object = {}): A2uiMessage =>
  ({
    version: '1.0',
    createSurface: { surfaceId: 'out_1', catalogId: A2UI_BASIC_CATALOG_ID, components, dataModel, ...over },
  }) as A2uiMessage;

const outside = (
  messages: A2uiMessage[],
  origin: Surface['origin'] = { from: 'file', name: 'x.a2ui.json' },
): Surface =>
  ({
    id: 'sf_0123456789abcdef',
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: null,
    kind: 'a2ui',
    spec: { messages },
    catalog: 0,
    source: 'outside',
    origin,
    private: false,
    tainted: true,
    status: 'shown',
    wait: false,
    deadline: null,
    behind_gate: false,
    answer: null,
    created_at: '2026-11-24T00:00:00.000Z',
    answered_at: null,
  }) as Surface;

const sent = (line = 'Sent to the Weather server.'): { send: SendAction; calls: any[] } => {
  const calls: any[] = [];
  const send: SendAction = vi.fn(async (_id, a) => {
    calls.push(a);
    return { outcome: 'sent' as const, line };
  });
  return { send, calls };
};

const draw = (messages: A2uiMessage[], send?: SendAction, origin?: Surface['origin']) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <A2uiSurface surface={outside(messages, origin)} {...(send && { send })} />
    </QueryClientProvider>,
  );

describe("A2UI's conformance cases, through the processor", () => {
  const cases = JSON.parse(
    file('../../../packages/contracts/test/fixtures/a2ui-1.0/data_model.cases.json'),
  ) as {
    name: string;
    initial: unknown;
    steps: {
      op: string;
      path: string;
      value?: unknown;
      expect?: unknown;
      expect_absent?: boolean;
      expect_error?: unknown;
    }[];
  }[];
  for (const c of cases)
    it(c.name, () => {
      const p = new SurfaceProcessor();
      p.apply({
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          catalogId: A2UI_BASIC_CATALOG_ID,
          components: [{ id: 'root', component: 'Text', text: 'x' }],
          dataModel: structuredClone(c.initial),
        },
      } as A2uiMessage);
      for (const s of c.steps) {
        if (s.expect_error !== undefined) return;
        if (s.op === 'get') {
          if (s.expect_absent) expect(p.get(s.path)).toBeUndefined();
          else if ('expect' in s) expect(p.get(s.path)).toEqual(s.expect);
        } else
          p.apply({
            version: '1.0',
            updateDataModel: { surfaceId: 's', path: s.path, value: s.op === 'set' ? s.value : null },
          } as A2uiMessage);
      }
    });
});

describe('the processor and messages from outside', () => {
  const made = () => {
    const p = new SurfaceProcessor();
    p.apply(create([{ id: 'root', component: 'Text', text: 'one' }], { a: 1 }));
    return p;
  };
  it('patches components by id and the data by path, and a delete clears the surface', () => {
    const p = made();
    p.apply({
      version: '1.0',
      updateComponents: { surfaceId: 'out_1', components: [{ id: 'root', component: 'Text', text: 'two' }] },
    } as A2uiMessage);
    expect(p.component('root')?.text).toBe('two');
    p.apply({ version: '1.0', updateDataModel: { surfaceId: 'out_1', path: '/a', value: 2 } } as A2uiMessage);
    expect(p.get('/a')).toBe(2);
    p.apply({ version: '1.0', deleteSurface: { surfaceId: 'out_1' } } as A2uiMessage);
    expect(p.alive).toBe(false);
    expect(p.root).toBeUndefined();
  });
  it('ignores a message for another surface, one after the delete, and a component with no id', () => {
    const p = made();
    p.apply({
      version: '1.0',
      updateDataModel: { surfaceId: 'someone_else', path: '/a', value: 99 },
    } as A2uiMessage);
    p.apply({
      version: '1.0',
      updateComponents: {
        surfaceId: 'someone_else',
        components: [{ id: 'root', component: 'Text', text: 'hijacked' }],
      },
    } as A2uiMessage);
    p.apply({ version: '1.0', deleteSurface: { surfaceId: 'someone_else' } } as A2uiMessage);
    expect(p.get('/a')).toBe(1);
    expect(p.root?.text).toBe('one');
    expect(p.alive).toBe(true);
    p.apply({
      version: '1.0',
      updateComponents: { surfaceId: 'out_1', components: [{ component: 'Text' } as never] },
    } as A2uiMessage);
    expect(p.root?.text).toBe('one');
    p.apply({ version: '1.0', deleteSurface: { surfaceId: 'out_1' } } as A2uiMessage);
    p.apply({ version: '1.0', updateDataModel: { surfaceId: 'out_1', path: '/a', value: 5 } } as A2uiMessage);
    expect(p.get('/a')).toBeUndefined();
  });
  it('a create whose components are not a list does not throw', () => {
    const p = new SurfaceProcessor();
    expect(() =>
      p.apply({ version: '1.0', createSurface: { surfaceId: 'x', components: 'nope' } } as never),
    ).not.toThrow();
    expect(p.root).toBeUndefined();
  });
});

describe('the demo files, as the person opens them', () => {
  it('a short list of cards: an image, words and a button on each, from a list template with relative paths', () => {
    const msgs = JSON.parse(file('../../../docs/demo/a2ui/cards.a2ui.json')) as A2uiMessage[];
    const { container } = draw(msgs);
    expect(screen.getByText('Three things to try this week')).toBeInTheDocument();
    expect(screen.getByText('3 ideas, each one prompt away.')).toBeInTheDocument();
    for (const title of ['Spend by model', 'Compare two models', 'Plan a release'])
      expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Try this' })).toHaveLength(3);
    // The pictures are on this computer (data addresses), so they draw at once.
    expect(container.querySelectorAll('.a2-image img').length).toBe(3);
    expect(screen.getByText('From a file you opened', { exact: false })).toBeInTheDocument();
  });

  it('a booking form: a button waits on its checks, then reports only what the form holds', async () => {
    const msgs = JSON.parse(file('../../../docs/demo/a2ui/booking.a2ui.json')) as A2uiMessage[];
    const { send, calls } = sent('Nothing was sent: this came from a file.');
    draw(msgs, send);
    const button = screen.getByRole('button', { name: 'Request the booking' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name for the booking'), { target: { value: 'Sam Rivera' } });
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-03' } });
    expect(button).toBeEnabled();
    fireEvent.click(screen.getByLabelText('9:00 pm'));
    fireEvent.click(screen.getByLabelText('A table by the window, if there is one'));
    fireEvent.click(button);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      component_id: 'submit',
      name: 'book_table',
      context: {
        booking: { name: 'Sam Rivera', date: '2026-12-03', slot: ['21:00'], party: 2, window: true },
      },
    });
    expect(await screen.findByText('Nothing was sent: this came from a file.')).toBeInTheDocument();
  });
});

describe('each basic component', () => {
  it('Text, Icon, Divider, Row, Column, Card and Tabs', () => {
    draw([
      create([
        { id: 'root', component: 'Card', child: 'col' },
        { id: 'col', component: 'Column', children: ['t', 'cap', 'ic', 'dv', 'row', 'tabs'] },
        { id: 't', component: 'Text', text: 'Plain words' },
        { id: 'cap', component: 'Text', text: 'A caption', variant: 'caption' },
        { id: 'ic', component: 'Icon', name: 'check' },
        { id: 'dv', component: 'Divider' },
        { id: 'row', component: 'Row', children: ['a', 'b'], justify: 'spaceBetween' },
        { id: 'a', component: 'Text', text: 'Left' },
        { id: 'b', component: 'Text', text: 'Right' },
        {
          id: 'tabs',
          component: 'Tabs',
          tabs: [
            { title: 'One', child: 'ta' },
            { title: 'Two', child: 'tb' },
          ],
        },
        { id: 'ta', component: 'Text', text: 'First tab' },
        { id: 'tb', component: 'Text', text: 'Second tab' },
      ]),
    ]);
    expect(screen.getByText('Plain words').closest('p')).toHaveAttribute('data-variant', 'body');
    expect(screen.getByText('A caption').closest('p')).toHaveAttribute('data-variant', 'caption');
    expect(screen.getByText('Left')).toBeInTheDocument();
    expect(screen.getByText('First tab')).toBeInTheDocument();
    expect(screen.queryByText('Second tab')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(screen.getByText('Second tab')).toBeInTheDocument();
    expect(document.querySelector('hr.a2-divider')).not.toBeNull();
  });

  it('TextField, CheckBox, ChoicePicker (one and many), Slider and DateTimeInput write the local data model and report it on a press', async () => {
    const { send, calls } = sent();
    draw(
      [
        create(
          [
            {
              id: 'root',
              component: 'Column',
              children: ['tf', 'num', 'cb', 'one', 'many', 'sl', 'dt', 'go'],
            },
            { id: 'tf', component: 'TextField', label: 'Name', value: { '@path': '/f/name' } },
            {
              id: 'num',
              component: 'TextField',
              label: 'Count',
              variant: 'number',
              value: { '@path': '/f/count' },
            },
            { id: 'cb', component: 'CheckBox', label: 'Agree', value: { '@path': '/f/agree' } },
            {
              id: 'one',
              component: 'ChoicePicker',
              label: 'Size',
              variant: 'mutuallyExclusive',
              value: { '@path': '/f/size' },
              options: [
                { label: 'Small', value: 's' },
                { label: 'Large', value: 'l' },
              ],
            },
            {
              id: 'many',
              component: 'ChoicePicker',
              label: 'Extras',
              variant: 'multipleSelection',
              value: { '@path': '/f/extras' },
              options: [
                { label: 'Salt', value: 'salt' },
                { label: 'Pepper', value: 'pep' },
              ],
            },
            {
              id: 'sl',
              component: 'Slider',
              label: 'Heat',
              min: 0,
              max: 10,
              steps: 10,
              value: { '@path': '/f/heat' },
            },
            {
              id: 'dt',
              component: 'DateTimeInput',
              label: 'When',
              enableDate: true,
              enableTime: true,
              value: { '@path': '/f/when' },
            },
            { id: 'gt', component: 'Text', text: 'Go' },
            {
              id: 'go',
              component: 'Button',
              child: 'gt',
              action: { event: { name: 'save', context: { f: { '@path': '/f' } } } },
            },
          ],
          { f: { name: '', count: '', agree: false, size: [], extras: [], heat: 0, when: '' } },
        ),
      ],
      send,
    );
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText('Count'), { target: { value: '4' } });
    fireEvent.click(screen.getByLabelText('Agree'));
    fireEvent.click(screen.getByLabelText('Large'));
    fireEvent.click(screen.getByLabelText('Salt'));
    fireEvent.click(screen.getByLabelText('Pepper'));
    fireEvent.change(screen.getByLabelText('Heat'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('When'), { target: { value: '2026-12-03T19:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].context.f).toEqual({
      name: 'Sam',
      count: 4,
      agree: true,
      size: ['l'],
      extras: ['salt', 'pep'],
      heat: 7,
      when: '2026-12-03T19:30',
    });
  });

  it('an image on this computer draws, and an icon with no glyph of ours is left out rather than drawn from the surface', () => {
    const { container } = draw([
      create([
        { id: 'root', component: 'Column', children: ['im', 'ic'] },
        { id: 'im', component: 'Image', url: 'data:image/png;base64,iVBORw0KGgo=', description: 'A dot' },
        { id: 'ic', component: 'Icon', name: { svgPath: 'M0 0h10v10z' } },
      ]),
    ]);
    expect(container.querySelector('.a2-image img')).not.toBeNull();
    expect(container.querySelector('.a2-icon')).toBeNull();
    expect(container.querySelector('svg path[d="M0 0h10v10z"]')).toBeNull();
  });
});

describe('Modal (VB1)', () => {
  const modal = [
    create([
      { id: 'root', component: 'Column', children: ['t', 'm'] },
      { id: 't', component: 'Text', text: 'Before' },
      { id: 'm', component: 'Modal', trigger: 'open', content: 'terms' },
      { id: 'open', component: 'Button', child: 'open-t', action: { event: { name: 'opened' } } },
      { id: 'open-t', component: 'Text', text: 'Read the terms' },
      { id: 'terms', component: 'Text', text: 'You keep your files.' },
    ]),
  ];

  it('draws its trigger in place and the content in the dialog only once the trigger is pressed', async () => {
    const { send, calls } = sent();
    draw(modal, send);
    expect(screen.getByRole('button', { name: 'Read the terms' })).toBeInTheDocument();
    expect(screen.queryByText('You keep your files.')).toBeNull();
    // Nothing is said about it being left out: it is drawn.
    expect(screen.queryByText('Part of this came in a form NVX Ancile does not draw yet.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read the terms' }));
    const dialog = await screen.findByRole('dialog', { name: 'Read the terms' });
    expect(within(dialog).getByText('You keep your files.')).toBeInTheDocument();
    // Opening a modal is the person's own press: it never sends the trigger's action.
    expect(calls).toHaveLength(0);
  });
});

describe('what is not drawn', () => {
  it('shows a component the renderer does not draw as its name and words, and says so once', () => {
    draw([
      create([
        { id: 'root', component: 'Column', children: ['v', 'a', 't'] },
        { id: 'v', component: 'Video', url: 'https://example.com/a.mp4' },
        { id: 'a', component: 'AudioPlayer', url: 'https://example.com/a.mp3', description: 'A song' },
        { id: 't', component: 'Text', text: 'Still here' },
      ]),
    ]);
    expect(screen.getByText('[Video]')).toBeInTheDocument();
    expect(screen.getByText('[AudioPlayer: A song]')).toBeInTheDocument();
    expect(screen.getByText('Still here')).toBeInTheDocument();
    expect(screen.getAllByText('Part of this came in a form NVX Ancile does not draw yet.')).toHaveLength(1);
    // The media address is never turned into an element that fetches it.
    expect(document.querySelector('video, audio, source')).toBeNull();
  });

  it('draws what it can of a catalogue it does not have: the components it knows are drawn, the others are shown as text', () => {
    draw([
      create(
        [
          { id: 'root', component: 'Column', children: ['t', 'c'] },
          { id: 't', component: 'Text', text: 'Words' },
          { id: 'c', component: 'Chart', title: 'Sales' },
        ],
        {},
        { catalogId: 'https://example.com/other.json' },
      ),
    ]);
    expect(screen.getByText('Words')).toBeInTheDocument();
    expect(screen.getByText('[Chart: Sales]')).toBeInTheDocument();
    expect(screen.getAllByText('Part of this came in a form NVX Ancile does not draw yet.')).toHaveLength(1);
  });
});

describe('the caps', () => {
  it('a surface with too many components is shown as text and draws no inputs', () => {
    const many = Array.from({ length: A2UI_IN_LIMITS.components + 5 }, (_, i) => ({
      id: i === 0 ? 'root' : `t${i}`,
      component: 'TextField',
      label: `Field ${i}`,
      value: '',
    }));
    draw([create(many)]);
    expect(screen.getByText(/larger than NVX Ancile draws/)).toBeInTheDocument();
    expect(document.querySelector('input')).toBeNull();
  });

  it('a surface nested too deep, or one that loops, is shown as text', () => {
    const deep = Array.from({ length: A2UI_IN_LIMITS.depth + 3 }, (_, i) => ({
      id: i === 0 ? 'root' : `n${i}`,
      component: 'Column',
      children: [`n${i + 1}`],
    }));
    draw([create(deep)]);
    expect(screen.getByText(/nests deeper/)).toBeInTheDocument();
    cleanup();
    draw([
      create([
        { id: 'root', component: 'Column', children: ['b'] },
        { id: 'b', component: 'Column', children: ['root'] },
      ]),
    ]);
    expect(document.querySelector('.a2')).toBeNull();
  });

  it('a list template draws two hundred entries and says how many more there are', () => {
    const rows = Array.from({ length: A2UI_IN_LIMITS.templateItems + 40 }, (_, i) => ({ t: `Row ${i}` }));
    draw([
      create(
        [
          { id: 'root', component: 'List', children: { path: '/rows', componentId: 'item' } },
          { id: 'item', component: 'Text', text: { '@path': 't' } },
        ],
        { rows },
      ),
    ]);
    expect(screen.getAllByText(/^Row \d+$/)).toHaveLength(A2UI_IN_LIMITS.templateItems);
    expect(screen.getByText('40 more not shown here.')).toBeInTheDocument();
  });
});

describe('content from outside is untrusted', () => {
  it('hostile text is a text node: no script, no element, no Markdown', () => {
    const evil =
      '<script>window.__pwned = 1</script><img src=x onerror="window.__pwned = 2"> **bold** [a](javascript:alert(1))';
    const { container } = draw([create([{ id: 'root', component: 'Text', text: evil }])]);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[onerror]')).toBeNull();
    expect(container.querySelector('strong, a')).toBeNull();
    expect(screen.getByText(evil)).toBeInTheDocument();
    expect((window as Json).__pwned).toBeUndefined();
  });

  it('a javascript: address is never made into a link; a web address opens outside, as every link does, with its address shown', () => {
    const msgs = [
      create([
        { id: 'root', component: 'Column', children: ['bad', 'good'] },
        {
          id: 'bad',
          component: 'Button',
          child: 'bt',
          action: { functionCall: { '@call': 'openUrl', args: { url: 'javascript:alert(1)' } } },
        },
        { id: 'bt', component: 'Text', text: 'Click me' },
        {
          id: 'good',
          component: 'Button',
          child: 'gt',
          action: { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com/docs' } } },
        },
        { id: 'gt', component: 'Text', text: 'Read the docs' },
      ]),
    ];
    const { container } = draw(msgs);
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    const ok = screen.getByText('Read the docs').closest('a');
    expect(ok).toHaveAttribute('href', 'https://example.com/docs');
    expect(ok).toHaveAttribute('rel', 'noopener noreferrer');
    expect(ok).toHaveAttribute('title', 'Opens https://example.com/docs');
  });

  it('an image from another site is never fetched by the surface: the thread asks first, and the address is not in an img', () => {
    const { container } = draw([
      create([
        { id: 'root', component: 'Image', url: 'https://tracker.example.net/p.png', description: 'x' },
      ]),
    ]);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[src^="http"]')).toBeNull();
    // The thread's own rule is in charge: with no thread to remember a yes in, the picture stays a placeholder.
    expect(container.querySelector('.img-blocked, .img-ask')).not.toBeNull();
  });

  it('a field that asks for a secret is not drawn, with the reason in its place, and the rest of the surface is', () => {
    draw([
      create([
        { id: 'root', component: 'Column', children: ['f', 't'] },
        { id: 'f', component: 'TextField', label: 'Your password', variant: 'obscured', value: '' },
        { id: 't', component: 'Text', text: 'Sign in to continue' },
      ]),
    ]);
    expect(screen.getByText(/Your password: not drawn/)).toBeInTheDocument();
    expect(screen.getByText(/never draws a field that asks for a password or a key/)).toBeInTheDocument();
    expect(screen.getByText('Sign in to continue')).toBeInTheDocument();
    expect(document.querySelector('input')).toBeNull();
  });

  it('a button dressed as the gate is not drawn, and the button beside it is', () => {
    draw([
      create([
        { id: 'root', component: 'Column', children: ['b', 'ok'] },
        { id: 'b', component: 'Button', child: 't', action: { event: { name: 'go' } } },
        { id: 't', component: 'Text', text: 'Approve' },
        { id: 'ok', component: 'Button', child: 'ot', action: { event: { name: 'book' } } },
        { id: 'ot', component: 'Text', text: 'Book' },
      ]),
    ]);
    expect(screen.getByText(/only NVX Ancile asks for permission/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Book' })).toBeInTheDocument();
  });

  it('is marked as from outside, naming its source, and a server name is only text', () => {
    draw([create([{ id: 'root', component: 'Text', text: 'x' }])], undefined, {
      from: 'mcp',
      server: '<b>Weather</b>',
      tool: 'forecast',
    });
    const prov = document.querySelector('.sf__prov') as HTMLElement;
    expect(prov.textContent).toContain('From <b>Weather</b>');
    expect(prov.textContent).toContain('outside content');
    expect(prov.querySelector('b')).toBeNull();
  });
});

describe('a button', () => {
  it('reports only the action event it names, with its bindings read: nothing else of the data model, even when the surface asks for it', async () => {
    const { send, calls } = sent();
    draw(
      [
        create(
          [
            {
              id: 'root',
              component: 'Button',
              child: 't',
              action: { event: { name: 'pick', context: { id: { '@path': '/chosen' }, literal: 'x' } } },
            },
            { id: 't', component: 'Text', text: 'Pick' },
          ],
          { chosen: 'a', private_note: 'do not send me' },
          { sendDataModel: true },
        ),
      ],
      send,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pick' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ component_id: 'root', name: 'pick', context: { id: 'a', literal: 'x' } });
    expect(JSON.stringify(calls)).not.toContain('do not send me');
  });

  it('a second press while one is on its way is ignored, and a refusal says what to do', async () => {
    let finish: (v: { outcome: 'deny'; line: string }) => void = () => undefined;
    const send = vi.fn(
      () =>
        new Promise((r) => {
          finish = r as typeof finish;
        }),
    ) as unknown as SendAction;
    draw(
      [
        create([
          { id: 'root', component: 'Button', child: 't', action: { event: { name: 'go' } } },
          { id: 't', component: 'Text', text: 'Go' },
        ]),
      ],
      send,
    );
    const b = screen.getByRole('button', { name: 'Go' });
    fireEvent.click(b);
    fireEvent.click(b);
    expect(send).toHaveBeenCalledTimes(1);
    finish({ outcome: 'deny', line: 'This came from a file, so there is nothing to send it to.' });
    expect(
      await screen.findByText('This came from a file, so there is nothing to send it to.'),
    ).toBeInTheDocument();
    expect(within(document.body).getByRole('button', { name: 'Go' })).toBeEnabled();
  });
});

type Json = any;
