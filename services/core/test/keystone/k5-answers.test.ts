/**
 * ------------------------------------------------------------------
 *  Title    |  K5: the bar explains NVX Ancile from its guide, and draws from knowledge
 *  Ref      |  K5 · keystone/answer.ts, prompt.ts, surfaceAnswer.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A question about NVX Ancile reaches the one cheap model
 *           |  with only the guide passages it was sent, a few words
 *           |  and ONE surface come back, the source line is Core's own
 *           |  (the model cannot invent a section), and an action the
 *           |  registry does not have is dropped. A question about the
 *           |  world gets a surface that says it is the model's own
 *           |  knowledge. compose is offered by name, and the setting
 *           |  `reading.surfaceCards` chooses pre-made, custom or both.
 *  How      |  The real answer path and checker, a scripted model.
 * ------------------------------------------------------------------
 */

import {
  AVAILABLE_SURFACE_KINDS,
  type KeystoneAnswerEvent,
  type ModelConfig,
  REGISTRY,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { actionsFor, keystoneAnswers } from '../../src/keystone/answer';
import { asCards, KeystoneSurfaces } from '../../src/keystone/surfaceAnswer';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { keystoneRoutesFor } from '../../src/wiring/k4';

const model = {
  id: 'box/small',
  provider: 'box',
  provider_model: 'scripted',
  display_name: 'small',
  via: 'direct',
  family: 'box',
  context_window: 32_000,
  max_output: 4_096,
  capabilities: ['tools'],
  price: { input_per_mtok: 0.2, output_per_mtok: 0.6 },
  enabled: true,
  base_url: 'https://api.example.com/v1',
  tier: 'fast',
} as ModelConfig;

const GUIDE = [
  {
    title: 'Panes and floating windows',
    section: 'Float a pane',
    text: 'Press Ctrl Alt F with a pane in focus, or press Ctrl K and choose Float this pane as a window, or tile the window back.',
  },
];

function world(
  script: (req: {
    system?: string;
    messages: { content: unknown }[];
    tools?: { name: string }[];
  }) => unknown[],
) {
  const sent: { system?: string; messages: { content: unknown }[]; tools?: { name: string }[] }[] = [];
  const store = new MemorySurfaceStore();
  const surfaces = new KeystoneSurfaces();
  surfaces.bindService({
    deps: { gate: { check: async () => ({ outcome: 'allow' }) }, store, workspaceId: 'wsp_x' },
    read: async () => null,
  } as never);
  let searched = 0;
  const nothing = async () => {
    searched += 1;
    return [];
  };
  const answers = keystoneAnswers({
    workspaceId: 'wsp_x',
    registry: { chain: () => [model], tierOf: () => 'fast' } as never,
    gateway: {
      async *stream(_c: unknown, req: never) {
        sent.push(req);
        for (const chunk of script(req)) yield { type: 'chunk', chunk };
        yield {
          type: 'chunk',
          chunk: { type: 'finish', finishReason: 'stop', usage: { inputTokens: 120, outputTokens: 30 } },
        };
      },
    } as never,
    threads: {} as never,
    isPrivate: async () => false,
    search: { passages: nothing, messages: nothing } as never,
    readNotebook: async () => null,
    readThread: async () => null,
    surfaces,
  });
  const ask = async (question: string, guide?: typeof GUIDE) => {
    const ctl = new AbortController();
    const p = await answers.prepare(
      { question, read: { notebook: false, thread: false }, ...(guide ? { guide } : {}) },
      ctl.signal,
    );
    const out: KeystoneAnswerEvent[] = [];
    for await (const e of answers.run(p, ctl.signal)) out.push(e);
    return out;
  };
  return { ask, sent, surfaces, searched: () => searched };
}

const words = (t: string) => ({ type: 'text', delta: t });
const emit = (args: unknown) => ({ type: 'tool_call', callId: 'c1', tool: 'surface_emit', args });
const FLOAT = {
  kind: 'action',
  spec: {
    title: 'Float this pane',
    why: 'Floats the pane you are in as a window.',
    actions: [{ id: 'float', label: 'Float this pane', action: 'float-pane' }],
  },
};

describe('a question about NVX Ancile', () => {
  it('reaches the cheap model with only the guide, a few words and one action card, and a source line Core wrote', async () => {
    const w = world(() => [words('Press Ctrl Alt F with a pane in focus.'), emit(FLOAT)]);
    const ev = await w.ask('how do I float a window?', GUIDE);
    const sent = w.sent[0];
    expect(sent?.system).toContain('Use only the guide passages');
    expect(String(sent?.messages[0]?.content)).toContain(
      '<guide n="1" title="Panes and floating windows" section="Float a pane">',
    );
    expect(String(sent?.messages[0]?.content)).toContain('float-pane');
    expect(sent?.tools?.map((t) => t.name)).toEqual(['surface_emit']);
    expect(w.searched()).toBe(0); // the guide is the whole material: the workspace is not searched
    const types = ev.map((e) => e.type);
    expect(types).toEqual(['start', 'delta', 'surface_open', 'surface_done', 'delta', 'done']);
    const open = ev.find((e) => e.type === 'surface_open');
    expect(open).toMatchObject({ rung: 3, surface: { kind: 'action' } });
    expect((open as { line: string }).line).toBe(
      'From the guide: Panes and floating windows › Float a pane.',
    );
    expect(
      ev
        .filter((e) => e.type === 'delta')
        .map((e) => (e as { text: string }).text)
        .join(''),
    ).toContain('From the guide: Panes and floating windows › Float a pane.');
    // The token thrift: what one guide question sends, in characters (about four to a token).
    const chars = String(sent?.system).length + String(sent?.messages[0]?.content).length;
    expect(chars).toBeLessThan(3200);
  });

  it('drops an action the registry does not have: the words stand, no surface is drawn', async () => {
    const w = world(() => [
      words('Press Ctrl Alt F.'),
      emit({
        kind: 'action',
        spec: {
          title: 'Launch',
          why: 'x',
          actions: [{ id: 'a', label: 'Launch it', action: 'launch-rocket' }],
        },
      }),
    ]);
    const ev = await w.ask('how do I float a window?', GUIDE);
    expect(ev.some((e) => e.type === 'surface_open')).toBe(false);
    expect(ev.at(-1)).toMatchObject({ type: 'done' });
  });

  it('names only registry actions the question points at', () => {
    expect(actionsFor('how do I float a window?').map((a) => a.id)).toContain('float-pane');
    expect(actionsFor('how does the agents board work?').map((a) => a.id)).toContain('open-agents-pane');
    expect(actionsFor('qq zz')).toEqual([]);
  });
});

describe('a question about the world', () => {
  it('draws one surface from the model and says it is its own knowledge, not live data', async () => {
    const w = world(() => [
      words('From my own knowledge: two ways.'),
      emit({
        kind: 'choices',
        spec: {
          ask: 'Which?',
          options: [
            { id: 'a', label: 'A', note: 'a' },
            { id: 'b', label: 'B', note: 'b' },
          ],
          default: 'a',
        },
      }),
    ]);
    const ev = await w.ask('which store is better for runs');
    expect(w.sent[0]?.system).toContain('your own knowledge, not live data');
    const open = ev.find((e) => e.type === 'surface_open') as { line?: string } | undefined;
    expect(open?.line).toBe('From the model’s own knowledge (small). Not live data.');
  });
});

describe('the example knowledge questions, drawn with a pre-made kind until compose lands', () => {
  // compare holds two to five items by up to eight attributes, so a pinout reads across: one column for each pin.
  const pins = [
    'Ground',
    'Trigger',
    'Output',
    'Reset',
    'Control voltage',
    'Threshold',
    'Discharge',
    'Supply',
  ];
  const roles = [
    '0 V',
    'Starts the timing',
    'Drives the load',
    'Low stops it',
    'Sets the levels',
    'Ends the timing',
    'Empties the capacitor',
    '4.5 to 16 V',
  ];
  const PINOUT = {
    kind: 'compare',
    spec: {
      title: 'IC555 pins',
      attributes: pins.map((_, i) => ({ id: `p${i + 1}`, label: `Pin ${i + 1}` })),
      items: [
        { id: 'name', label: 'Name', cells: pins },
        { id: 'role', label: 'What it does', cells: roles },
      ],
    },
  };
  const NAMES = ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  const PLANETS = {
    kind: 'compare',
    spec: {
      title: 'Distance from the Sun, about',
      attributes: NAMES.map((n) => ({ id: n.toLowerCase(), label: n })),
      items: [
        {
          id: 'km',
          label: 'Million km',
          cells: ['58', '108', '150', '228', '778', '1,434', '2,871', '4,495'],
        },
        { id: 'au', label: 'AU', cells: ['0.4', '0.7', '1', '1.5', '5.2', '9.6', '19.2', '30.1'] },
      ],
    },
  };
  for (const [q, spec] of [
    ['pins on an IC555', PINOUT],
    ['how far are the planets from the sun', PLANETS],
  ] as const)
    it(`"${q}": one cheap call, one surface through the real checker, said to be the model's own knowledge`, async () => {
      const w = world(() => [words('From my own knowledge, here they are.'), emit(spec)]);
      const ev = await w.ask(q);
      const open = ev.find((e) => e.type === 'surface_open') as
        | { line?: string; surface: { kind: string } }
        | undefined;
      expect(open?.surface.kind).toBe('compare');
      expect(open?.line).toBe('From the model’s own knowledge (small). Not live data.');
      expect(w.sent).toHaveLength(1);
      const done = ev.at(-1) as { input_tokens: number; output_tokens: number };
      expect(done.input_tokens + done.output_tokens).toBeGreaterThan(0);
    });
});

describe('compose in the bar, and the setting reading.surfaceCards', () => {
  it('is offered beside the pre-made kinds when the catalogue draws it, by the person’s choice', () => {
    const s = new KeystoneSurfaces();
    const had = AVAILABLE_SURFACE_KINDS.slice();
    (AVAILABLE_SURFACE_KINDS as unknown as string[]).push('compose');
    try {
      expect(s.kinds('both')).toContain('compose' as never);
      expect(s.kinds('both')).toContain('choices');
      expect(s.kinds('premade')).not.toContain('compose' as never);
      expect(s.kinds('custom')).toEqual(['compose' as never]);
    } finally {
      (AVAILABLE_SURFACE_KINDS as unknown as string[]).length = 0;
      (AVAILABLE_SURFACE_KINDS as unknown as string[]).push(...had);
    }
  });

  it('offers compose beside the pre-made kinds now that the catalogue draws it (nothing pushed, nothing faked)', () => {
    const s = new KeystoneSurfaces();
    expect(AVAILABLE_SURFACE_KINDS).toContain('compose');
    expect(s.kinds('both')[0]).toBe('compose');
    expect(s.kinds('premade')).not.toContain('compose');
    expect(s.kinds('custom')).toEqual(['compose']);
    s.bindService({
      deps: {
        gate: { check: async () => ({ outcome: 'allow' }) },
        store: new MemorySurfaceStore(),
        workspaceId: 'wsp_x',
      },
    } as never);
    const names = (cards: 'both' | 'premade' | 'custom') =>
      (s.tools(cards)[0]?.description ?? '').includes('compose');
    expect(names('both')).toBe(true);
    expect(names('custom')).toBe(true);
    expect(names('premade')).toBe(false);
  });

  it("reads the id CMP1 registered ('reading.surfaceCards') from the real preferences, so a drift of the id fails here", async () => {
    // The id the Settings row writes, taken from the registry itself and not typed again here.
    const row = REGISTRY.find((r) => r.id === 'reading.surfaceCards');
    const id = (row as { pref?: string } | undefined)?.pref ?? 'x';
    expect(row, 'the Cards in answers row is registered').toBeDefined();
    const values = (v: Record<string, unknown>) => ({
      get: async () => ({ values: v }),
    });
    const bind = async (v: Record<string, unknown>) => {
      const s = new KeystoneSurfaces();
      keystoneRoutesFor(
        {
          owner: { workspaceId: 'wsp_x' },
          registry: { get: () => undefined },
          gateway: {},
          threads: {},
          notebooks: {},
          kn: { post: async () => ({}) },
          scopeStore: { getPatch: async () => ({ patch: {} }) },
          preferences: values(v),
        } as never,
        async () => false,
        s,
      );
      return s.cards();
    };
    expect(await bind({ [id]: 'custom' })).toBe('custom');
    expect(await bind({ [id]: 'premade' })).toBe('premade');
    // A missing or unknown value means both; the old guess (`surfaces.cards`) is not read.
    expect(await bind({})).toBe('both');
    expect(await bind({ [id]: 'sideways' })).toBe('both');
    expect(await bind({ 'surfaces.cards': 'custom' })).toBe('both');
  });

  it('reads the setting by name and means both when it is absent or odd', async () => {
    expect(asCards(undefined)).toBe('both');
    expect(asCards('premade')).toBe('premade');
    expect(asCards('custom')).toBe('custom');
    expect(asCards('nonsense')).toBe('both');
    const s = new KeystoneSurfaces();
    expect(await s.cards()).toBe('both');
    s.bindCards(async () => 'custom');
    expect(await s.cards()).toBe('custom');
    s.bindCards(async () => {
      throw new Error('unreadable');
    });
    expect(await s.cards()).toBe('both');
  });
});
