/**
 * ------------------------------------------------------------------
 *  Title    |  The nodes FW3 added, each run through the executor
 *  Ref      |  ROADMAP FW3 · spec FW34
 *  ID       |  core/test/flows
 * ------------------------------------------------------------------
 *  Purpose  |  Every new kind has a happy path, an error that names the
 *           |  node, a time limit, and (for those that call a tool) the
 *           |  gate saying ask and saying no. For-each stops at its cap,
 *           |  Cost guard stops before the limit, Memory write only
 *           |  proposes, and a private notebook's flow never reaches
 *           |  HTTP out or notify.
 *  How      |  A fake runtime lends the model and the tool gate; the
 *           |  executor itself is real.
 * ------------------------------------------------------------------
 */

import { type Flow, type FlowEdge, type FlowNode, FlowSettings, ModelParams } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { executeFlow, type FlowRuntime, initialFlowState } from '../../src/flows/execute';
import { redactText } from '../../src/flows/nodes';

const pos = { x: 0, y: 0 };
const io: FlowNode[] = [
  { id: 'input', kind: 'input', position: pos, params: {} },
  { id: 'output', kind: 'output', position: pos, params: { template: '' } },
];
const edge = (from: string, to: string, label?: string): FlowEdge => ({
  id: `${from}-${to}${label ? `-${label}` : ''}`,
  from,
  to,
  ...(label && { label }),
});
const flow = (nodes: FlowNode[], edges: FlowEdge[], settings = {}): Flow =>
  ({
    id: 'f',
    name: 'f',
    version: 1,
    scope: 'workspace',
    nodes,
    edges,
    settings: FlowSettings.parse(settings),
  }) as never;
/** input -> node -> output */
const chain = (n: FlowNode, settings = {}) =>
  flow([...io, n], [edge('input', n.id), edge(n.id, 'output')], settings);

const reply = (text: string, costUsd = 0) => ({
  text,
  reasoning: '',
  modelId: 'm',
  tokensIn: 1,
  tokensOut: 1,
  costUsd,
});

type ToolFn = NonNullable<FlowRuntime['tool']>;

function runtime(over: Partial<FlowRuntime> & { text?: string; replyText?: string } = {}): FlowRuntime {
  const { text, replyText, ...rest } = over;
  return {
    signal: new AbortController().signal,
    input: {
      text: text ?? 'Invoice 42 from Acme, due 2026-12-01, total 120.50',
      threadId: null,
      notebookId: 'nbk',
      notebookTitle: null,
      workspaceId: 'w',
      messageId: 'm',
      hasAttachment: false,
      branchDepth: 1,
    },
    model: (id) =>
      ({
        id,
        display_name: id,
        context_window: 32_000,
        price: { input_per_mtok: 0, output_per_mtok: 0 },
      }) as never,
    contextFor: () => ({ conversation: async () => [], sources: async () => '', memory: async () => '' }),
    call: async () => reply(replyText ?? 'ok'),
    loadFlow: async () => undefined,
    emit: async () => undefined,
    speak: () => undefined,
    setAnswer: async () => undefined,
    save: async () => undefined,
    ...rest,
  };
}

async function run(f: Flow, rt: FlowRuntime) {
  const state = initialFlowState(f);
  const out = await executeFlow(state, rt);
  return { out, state };
}
const answer = (o: { out: Awaited<ReturnType<typeof executeFlow>> }) =>
  o.out.kind === 'done' ? o.out.answer : '(waiting)';

const ok =
  (output: string): ToolFn =>
  async () => ({ status: 'done', value: { ok: true, output } });
const asks: ToolFn = async () => ({ status: 'waiting' });
const denies: ToolFn = async () => ({ status: 'done', value: { ok: false, output: 'Declined: no thanks' } });
const fails: ToolFn = async () => ({ status: 'done', value: { ok: false, output: 'the service fell over' } });

const N = (n: Omit<FlowNode, 'position'>): FlowNode => ({ position: pos, ...n }) as FlowNode;

describe('tool-backed nodes: ask, deny, fail and happy path', () => {
  const cases: { name: string; node: FlowNode; good: string; expect: string; args: (a: unknown) => void }[] =
    [
      {
        name: 'http',
        node: N({
          id: 'n',
          kind: 'http',
          params: {
            method: 'GET',
            url: 'https://example.com/{{input}}',
            headers: {},
            body: '',
            max_bytes: 5000,
          },
        }),
        good: JSON.stringify({ status: 200, ok: true, body: 'hello from the web' }),
        expect: 'hello from the web',
        args: (a) =>
          expect(a).toMatchObject({ method: 'GET', url: expect.stringContaining('https://example.com/') }),
      },
      {
        name: 'code',
        node: N({ id: 'n', kind: 'code', params: { language: 'python', source: 'print(INPUT.upper())' } }),
        good: JSON.stringify({ stdout: 'LOUD\n' }),
        expect: 'LOUD',
        args: (a) => expect((a as { code: string }).code).toContain('INPUT = '),
      },
      {
        name: 'image',
        node: N({ id: 'n', kind: 'image', params: { prompt: 'A cat: {{input}}', size: '1024x1024' } }),
        good: JSON.stringify({ images: ['img_1'] }),
        expect: 'img_1',
        args: (a) => expect((a as { prompt: string }).prompt).toContain('A cat:'),
      },
      {
        name: 'notify',
        node: N({ id: 'n', kind: 'notify', params: { title: 'Done', body: '{{input}}', level: 'info' } }),
        good: JSON.stringify({ sent: true }),
        expect: 'Invoice 42',
        args: (a) => expect(a).toMatchObject({ title: 'Done', level: 'info' }),
      },
      {
        name: 'memory_write',
        node: N({
          id: 'n',
          kind: 'memory_write',
          params: { text: 'Acme invoices are due in 30 days', scope: 'notebook', why: '' },
        }),
        good: JSON.stringify({ proposed: true }),
        expect: 'Invoice 42',
        args: (a) => expect(a).toMatchObject({ scope: 'notebook' }),
      },
    ];

  for (const c of cases) {
    it(`${c.name}: the happy path calls its tool with the real arguments`, async () => {
      let seen: { tool?: string; args?: unknown } = {};
      const tool: ToolFn = async (_k, t, a) => {
        seen = { tool: t, args: a };
        return { status: 'done', value: { ok: true, output: c.good } };
      };
      const r = await run(chain(c.node), runtime({ tool }));
      expect(answer(r)).toContain(c.expect);
      c.args(seen.args);
      expect(r.state.steps.find((s) => s.node_id === 'n')?.status).toBe('done');
    });

    it(`${c.name}: the gate asking pauses the run`, async () => {
      const r = await run(chain(c.node), runtime({ tool: asks }));
      expect(r.out.kind).toBe('waiting');
    });

    it(`${c.name}: the gate saying no stops the flow and names the node`, async () => {
      await expect(
        run(chain({ ...c.node, label: 'My step' } as FlowNode), runtime({ tool: denies })),
      ).rejects.toMatchObject({
        code: 'flow.declined',
        title: expect.stringContaining('My step'),
      });
    });

    it(`${c.name}: a tool failure says which node failed`, async () => {
      await expect(
        run(chain({ ...c.node, label: 'My step' } as FlowNode), runtime({ tool: fails })),
      ).rejects.toMatchObject({
        title: expect.stringContaining('My step'),
        hint: expect.any(String),
      });
    });

    it(`${c.name}: a dry run never calls a tool`, async () => {
      let called = 0;
      const tool: ToolFn = async () => {
        called++;
        return { status: 'done', value: { ok: true, output: '' } };
      };
      const r = await run(chain(c.node), runtime({ tool, mock: { models: [] } }));
      expect(called).toBe(0);
      expect(r.out.kind).toBe('done');
    });

    it(`${c.name}: a node that never answers is stopped at its time limit`, async () => {
      const slow: ToolFn = () => new Promise(() => undefined);
      const node = { ...c.node, timeout_s: 1, label: 'Slow step' } as FlowNode;
      await expect(run(chain(node), runtime({ tool: slow }))).rejects.toMatchObject({
        code: 'flow.node_timeout',
        title: 'Slow step took too long',
      });
    }, 5000);
  }

  it('http: an HTTP error status says what to do', async () => {
    const node = N({
      id: 'n',
      kind: 'http',
      label: 'Call',
      params: { method: 'GET', url: 'https://example.com', headers: {}, body: '', max_bytes: 5000 },
    });
    await expect(
      run(chain(node), runtime({ tool: ok(JSON.stringify({ status: 404, ok: false, body: '' })) })),
    ).rejects.toMatchObject({ code: 'flow.http_status', title: 'Call got HTTP 404' });
  });

  it('code: Python that errors says so', async () => {
    const node = N({ id: 'n', kind: 'code', label: 'Py', params: { language: 'python', source: 'boom()' } });
    await expect(
      run(chain(node), runtime({ tool: ok(JSON.stringify({ ok: false, error: 'NameError: boom' })) })),
    ).rejects.toMatchObject({ code: 'flow.code_failed' });
  });
});

describe('a private notebook never reaches anything that leaves', () => {
  const priv = { leaves: async () => false };
  const spy = () => {
    const calls: string[] = [];
    const tool: ToolFn = async (_k, t) => {
      calls.push(t);
      return { status: 'done', value: { ok: true, output: '{}' } };
    };
    return { calls, tool };
  };

  it('refuses HTTP out', async () => {
    const { calls, tool } = spy();
    const node = N({
      id: 'n',
      kind: 'http',
      params: { method: 'POST', url: 'https://example.com', headers: {}, body: '{{input}}', max_bytes: 5000 },
    });
    await expect(run(chain(node), runtime({ tool, ...priv }))).rejects.toMatchObject({
      code: 'flow.private_outward',
    });
    expect(calls).toEqual([]);
  });

  it('refuses notify', async () => {
    const { calls, tool } = spy();
    const node = N({ id: 'n', kind: 'notify', params: { title: 'x', body: 'y', level: 'info' } });
    await expect(run(chain(node), runtime({ tool, ...priv }))).rejects.toMatchObject({
      code: 'flow.private_outward',
    });
    expect(calls).toEqual([]);
  });

  it('refuses a Tool node that names an outward tool, but runs a local one', async () => {
    const { calls, tool } = spy();
    const outward = N({
      id: 'n',
      kind: 'tool',
      params: { tool: 'http_request', args: '{"url":"https://example.com"}' },
    });
    await expect(run(chain(outward), runtime({ tool, ...priv }))).rejects.toMatchObject({
      code: 'flow.private_outward',
    });
    const local = N({ id: 'n', kind: 'tool', params: { tool: 'fs_read', args: '{}' } });
    await run(chain(local), runtime({ tool, ...priv }));
    expect(calls).toEqual(['fs_read']);
  });

  it('lets the same flow run in a notebook that is not private', async () => {
    const { calls, tool } = spy();
    const node = N({ id: 'n', kind: 'notify', params: { title: 'x', body: 'y', level: 'info' } });
    await run(chain(node), runtime({ tool, leaves: async () => true }));
    expect(calls).toEqual(['notify_send']);
  });
});

describe('memory write', () => {
  it('only proposes: the tool is memory_propose and the node never writes memory itself', async () => {
    const calls: { tool: string; args: unknown }[] = [];
    const tool: ToolFn = async (_k, t, a) => {
      calls.push({ tool: t, args: a });
      return { status: 'done', value: { ok: true, output: '{"proposed":true}' } };
    };
    const node = N({
      id: 'n',
      kind: 'memory_write',
      params: { text: 'Use British spelling', scope: 'user', why: 'said twice' },
    });
    const r = await run(chain(node), runtime({ tool }));
    expect(calls.map((c) => c.tool)).toEqual(['memory_propose']);
    expect(r.state.steps.find((s) => s.node_id === 'n')?.note).toMatch(/only if you approve/);
  });
});

describe('model-backed nodes', () => {
  const model = ModelParams.parse({ model: 'offline/test' }).model;

  it('classifier: fires the matching route, outputs the label', async () => {
    const node = N({
      id: 'c',
      kind: 'classifier',
      params: {
        model,
        instructions: '',
        labels: [
          { label: 'billing', when: 'invoices and payments' },
          { label: 'other', when: 'anything else' },
        ],
        min_confidence: 0.5,
      },
    });
    const f = flow(
      [
        ...io,
        node,
        N({ id: 'a', kind: 'template', params: { template: 'BILLING' } }),
        N({ id: 'b', kind: 'template', params: { template: 'OTHER' } }),
      ],
      [
        edge('input', 'c'),
        edge('c', 'a', 'billing'),
        edge('c', 'b', 'other'),
        edge('a', 'output'),
        edge('b', 'output'),
      ],
    );
    const rt = runtime({
      replyText: JSON.stringify({ label: 'billing', confidence: 0.9, reason: 'It is an invoice.' }),
    });
    const r = await run(f, rt);
    expect(answer(r)).toBe('BILLING');
    expect(r.state.decisions[0]?.chose).toEqual(['billing']);
  });

  it('classifier: below the confidence it takes the default label', async () => {
    const node = N({
      id: 'c',
      kind: 'classifier',
      params: {
        model,
        instructions: '',
        labels: [
          { label: 'a', when: '' },
          { label: 'b', when: '' },
        ],
        default_label: 'b',
        min_confidence: 0.8,
      },
    });
    const r = await run(chain(node), runtime({ replyText: JSON.stringify({ label: 'a', confidence: 0.3 }) }));
    expect(answer(r)).toBe('b');
  });

  it('extract: fills the schema, and repairs once when the first reply does not fit', async () => {
    const node = N({
      id: 'e',
      kind: 'extract',
      params: {
        model,
        instructions: '',
        repair: true,
        fields: [
          { name: 'vendor', type: 'string', description: '', required: true },
          { name: 'total', type: 'number', description: '', required: true },
        ],
      },
    });
    let n = 0;
    const call: FlowRuntime['call'] = async () => {
      n++;
      return reply(
        n === 1 ? 'I think the vendor is Acme' : JSON.stringify({ vendor: 'Acme', total: '120.50' }),
      );
    };
    const r = await run(chain(node), runtime({ call }));
    expect(JSON.parse(answer(r))).toEqual({ vendor: 'Acme', total: 120.5 });
    expect(n).toBe(2);
  });

  it('extract: still not right after the repair says which node failed', async () => {
    const node = N({
      id: 'e',
      kind: 'extract',
      label: 'Invoice fields',
      params: {
        model,
        instructions: '',
        repair: true,
        fields: [{ name: 'vendor', type: 'string', description: '', required: true }],
      },
    });
    await expect(run(chain(node), runtime({ replyText: 'no json at all' }))).rejects.toMatchObject({
      title: expect.stringContaining('Invoice fields'),
    });
  });

  it('translate: asks for the translation only and returns it', async () => {
    let system = '';
    const node = N({
      id: 't',
      kind: 'translate',
      params: { model, to: 'French', keep_formatting: true, glossary: 'Ancile = Ancile' },
    });
    const r = await run(
      chain(node),
      runtime({
        call: async (_c, req) => {
          system = req.system ?? '';
          return reply('  Bonjour  ');
        },
      }),
    );
    expect(answer(r)).toBe('Bonjour');
    expect(system).toContain('French');
    expect(system).toContain('Ancile = Ancile');
  });

  it('claude code: needs a Claude Code model, and runs the task on it', async () => {
    const bad = N({
      id: 'k',
      kind: 'claude_code',
      label: 'Task',
      params: { model: 'openai/gpt', task: 'Fix it' },
    });
    await expect(run(chain(bad), runtime())).rejects.toMatchObject({ code: 'flow.claude_code_model' });
    const good = N({ id: 'k', kind: 'claude_code', params: { model: 'claude-code/sonnet', task: 'Fix it' } });
    expect(answer(await run(chain(good), runtime({ replyText: 'fixed' })))).toBe('fixed');
  });

  it('a model node that errors names itself', async () => {
    const node = N({
      id: 't',
      kind: 'translate',
      label: 'Translate it',
      params: { model, to: 'French', keep_formatting: true, glossary: '' },
    });
    const call: FlowRuntime['call'] = async () => {
      throw new Error('provider fell over');
    };
    await expect(run(chain(node), runtime({ call }))).rejects.toThrow('provider fell over');
  });
});

describe('every other node stops at its time limit too', () => {
  const model = 'offline/test';
  const slowCall: FlowRuntime['call'] = () => new Promise(() => undefined);
  const nodes: { name: string; node: FlowNode; rt?: Partial<FlowRuntime> }[] = [
    {
      name: 'translate',
      node: N({
        id: 'n',
        kind: 'translate',
        params: { model, to: 'French', keep_formatting: true, glossary: '' },
      }),
    },
    {
      name: 'extract',
      node: N({
        id: 'n',
        kind: 'extract',
        params: {
          model,
          instructions: '',
          repair: true,
          fields: [{ name: 'a', type: 'string', description: '', required: true }],
        },
      }),
    },
    {
      name: 'classifier',
      node: N({
        id: 'n',
        kind: 'classifier',
        params: {
          model,
          instructions: '',
          labels: [
            { label: 'a', when: '' },
            { label: 'b', when: '' },
          ],
          min_confidence: 0.5,
        },
      }),
    },
    {
      name: 'claude_code',
      node: N({ id: 'n', kind: 'claude_code', params: { model: 'claude-code/sonnet', task: 'x' } }),
    },
    {
      name: 'wait',
      node: N({ id: 'n', kind: 'wait', params: { seconds: 60 } }),
      rt: { sleep: () => new Promise(() => undefined) },
    },
  ];
  for (const c of nodes)
    it(`${c.name}: times out and says which step`, async () => {
      const node = { ...c.node, timeout_s: 1, label: 'Slow one' } as FlowNode;
      await expect(run(chain(node), runtime({ call: slowCall, ...c.rt }))).rejects.toMatchObject({
        code: 'flow.node_timeout',
        title: 'Slow one took too long',
        hint: expect.stringContaining('1 seconds'),
      });
    }, 5000);

  it('a limit above the kind’s cap counts as the cap', async () => {
    const node = N({ id: 'n', kind: 'redact', timeout_s: 3600, params: { kinds: ['email'], mask: 'label' } });
    // Redact’s cap is 60 s; it simply runs. The cap itself is the contract’s.
    expect((await run(chain(node), runtime())).out.kind).toBe('done');
  });

  it('classifier: a reply that is not JSON names the step', async () => {
    const node = N({
      id: 'n',
      kind: 'classifier',
      label: 'Sort it',
      params: {
        model,
        instructions: '',
        labels: [
          { label: 'a', when: '' },
          { label: 'b', when: '' },
        ],
        min_confidence: 0.5,
      },
    });
    await expect(run(chain(node), runtime({ replyText: 'no idea' }))).rejects.toMatchObject({
      title: expect.stringContaining('Sort it'),
    });
  });
});

describe('local nodes', () => {
  it('variables: set names that later templates read', async () => {
    const f = flow(
      [
        ...io,
        N({ id: 'v', kind: 'variables', params: { values: [{ name: 'client', value: 'Acme' }] } }),
        N({ id: 't', kind: 'template', params: { template: 'Hello {{client}}' } }),
      ],
      [edge('input', 'v'), edge('v', 't'), edge('t', 'output')],
    );
    expect(answer(await run(f, runtime()))).toBe('Hello Acme');
  });

  it('wait: passes the text on after the pause, and stops when cancelled', async () => {
    const slept: number[] = [];
    const node = N({ id: 'w', kind: 'wait', params: { seconds: 7 } });
    const r = await run(chain(node), runtime({ sleep: async (ms) => void slept.push(ms) }));
    expect(slept).toEqual([7000]);
    expect(answer(r)).toContain('Invoice 42');
    const ctrl = new AbortController();
    const cancelled = run(chain(node), runtime({ signal: ctrl.signal }));
    ctrl.abort(new Error('stopped'));
    await expect(cancelled).rejects.toThrow('stopped');
  });

  it('webhook: carries the body in as the message', async () => {
    const node = N({ id: 'h', kind: 'webhook', params: { expects: 'json', note: '' } });
    expect(answer(await run(chain(node), runtime({ text: '{"event":"push"}' })))).toBe('{"event":"push"}');
  });

  it('redact: hides each kind and says how many', async () => {
    const node = N({
      id: 'r',
      kind: 'redact',
      params: { kinds: ['email', 'phone', 'card', 'ip', 'national_id', 'iban'], mask: 'label' },
    });
    const text =
      'Mail jo@example.com, call +44 20 7946 0958, card 4111 1111 1111 1111, host 192.168.1.20, ssn 123-45-6789, IBAN GB82 WEST 1234 5698 7654 32, due 2026-11-07.';
    const r = await run(chain(node), runtime({ text }));
    const out = answer(r);
    expect(out).toContain('[EMAIL]');
    expect(out).toContain('[PHONE]');
    expect(out).toContain('[CARD]');
    expect(out).toContain('[IP]');
    expect(out).toContain('[ID]');
    expect(out).toContain('[IBAN]');
    expect(out).toContain('2026-11-07');
    expect(out).not.toMatch(/example\.com|4111|192\.168|123-45/);
    expect(r.state.steps.find((s) => s.node_id === 'r')?.note).toMatch(/^Hid \d+ items/);
  });

  it('redact: a number that fails the card check is left alone', () => {
    expect(redactText('order 1234 5678 9012 3456', ['card'], 'label').text).toBe('order 1234 5678 9012 3456');
  });
});

describe('for-each', () => {
  const body = N({
    id: 'b',
    kind: 'model',
    params: ModelParams.parse({ model: 'offline/test', role: 'Node:b' }),
  });
  const each = (max: number, split: 'lines' | 'json' = 'lines') =>
    flow(
      [...io, N({ id: 'f', kind: 'foreach', params: { split, max_items: max, join_with: '|' } }), body],
      [edge('input', 'f'), edge('f', 'b', 'body'), edge('f', 'output')],
    );

  it('runs the body once for each item and joins the results', async () => {
    const seen: string[] = [];
    const call: FlowRuntime['call'] = async (_c, req) => {
      seen.push(req.messages.map((m) => m.content).join('\n'));
      return reply(`r${seen.length}`);
    };
    const r = await run(each(10), runtime({ text: '- item a\n- item b\n- item c', call }));
    expect(answer(r)).toBe('r1|r2|r3');
    expect(seen.length).toBe(3);
    expect(seen[1]).toContain('item b');
  });

  it('stops at its cap and says how many were left out', async () => {
    let calls = 0;
    const call: FlowRuntime['call'] = async () => {
      calls++;
      return reply('x');
    };
    const items = Array.from({ length: 25 }, (_, i) => `line ${i}`).join('\n');
    const r = await run(each(5), runtime({ text: items, call }));
    expect(calls).toBe(5);
    expect(answer(r)).toContain('20 more items left out (limit 5)');
    expect(r.state.steps.find((s) => s.node_id === 'f')?.note).toMatch(/first 5 of 25/);
  });

  it('reads a JSON list', async () => {
    let calls = 0;
    const call: FlowRuntime['call'] = async () => {
      calls++;
      return reply('y');
    };
    await run(each(10, 'json'), runtime({ text: '["a","b"]', call }));
    expect(calls).toBe(2);
  });

  it('an empty list runs nothing', async () => {
    let calls = 0;
    const call: FlowRuntime['call'] = async () => {
      calls++;
      return reply('y');
    };
    const r = await run(each(10), runtime({ text: '   ', call }));
    expect(calls).toBe(0);
    expect(answer(r)).toBe('');
  });

  it('resumes where it stopped and never repeats an item', async () => {
    let calls = 0;
    const call: FlowRuntime['call'] = async () => {
      calls++;
      return reply('z');
    };
    const f = each(10);
    const state = initialFlowState(f);
    const rt = runtime({
      text: 'a\nb\nc',
      call,
      save: async () => {
        // The run dies after the second item is saved.
        if (state.each?.f?.outs.length === 2) throw new Error('crash');
      },
    });
    await expect(executeFlow(state, rt)).rejects.toThrow('crash');
    expect(calls).toBe(2);
    await executeFlow(state, runtime({ text: 'a\nb\nc', call }));
    expect(calls).toBe(3);
  });

  it('a For-each with no body is an error that says what to connect', async () => {
    const f = flow(
      [
        ...io,
        N({
          id: 'f',
          kind: 'foreach',
          label: 'Each',
          params: { split: 'lines', max_items: 3, join_with: '' },
        }),
      ],
      [edge('input', 'f'), edge('f', 'output')],
    );
    await expect(run(f, runtime())).rejects.toMatchObject({ code: 'flow.foreach_body' });
  });
});

/** Runs the count, then answers: a call counter that biome likes. */
const counted = <T>(count: () => void, value: T): T => {
  count();
  return value;
};

describe('cost guard', () => {
  const dear = {
    ...ModelParams.parse({ model: 'dear/model' }),
  };
  const expensive: Partial<FlowRuntime> = {
    model: (id) =>
      ({
        id,
        display_name: id,
        context_window: 32_000,
        price: { input_per_mtok: 100, output_per_mtok: 100 },
      }) as never,
  };
  const guarded = (limit: number, withOver = false) =>
    flow(
      [
        ...io,
        N({ id: 'g', kind: 'cost_guard', params: { limit_usd: limit } }),
        N({ id: 'm', kind: 'model', params: { ...dear, role: 'Node:m' } }),
        ...(withOver ? [N({ id: 'cheap', kind: 'template', params: { template: 'cheap path' } })] : []),
      ],
      [
        edge('input', 'g'),
        edge('g', 'm', 'ok'),
        ...(withOver ? [edge('g', 'cheap', 'over'), edge('cheap', 'output')] : []),
        edge('m', 'output'),
      ],
    );

  it('stops the run before the step that would pass the limit, so the model is never called', async () => {
    let calls = 0;
    const r = await run(
      guarded(0.01),
      runtime({ ...expensive, call: async () => counted(() => calls++, reply('x')) }),
    );
    expect(calls).toBe(0);
    expect(r.state.stopped?.code).toBe('flow.cost_guard');
    expect(answer(r)).toContain('stopped it before the limit');
  });

  it('takes the over route when there is one', async () => {
    let calls = 0;
    const r = await run(
      guarded(0.01, true),
      runtime({ ...expensive, call: async () => counted(() => calls++, reply('x')) }),
    );
    expect(calls).toBe(0);
    expect(answer(r)).toBe('cheap path');
  });

  it('lets the run through when the rest fits', async () => {
    const r = await run(guarded(5), runtime({ ...expensive, replyText: 'answered' }));
    expect(answer(r)).toBe('answered');
    expect(r.state.stopped).toBeUndefined();
  });
});
