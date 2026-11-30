/**
 * FW3 and FW4 in the Cockpit: every new node kind starts valid and says what it does in a line, the
 * inspector tells you what is wrong as you type, a step held at the gate shows as waiting on you, and the
 * template gallery filters by use and runs a sample on the offline test model.
 */
import { FlowNode, type FlowTemplate, FW3_KINDS, NODE_TIMEOUTS, RUNNABLE_KINDS } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { nodeSummary } from '../src/flows/describe';
import { KINDS, newNode, outputPorts } from '../src/flows/kinds';
import { NewFlowDialog } from '../src/flows/NewFlow';
import { problemsOf } from '../src/flows/NewNodeSettings';
import { nodeOfCall, useEditor } from '../src/flows/store';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';

const mocked = vi.mocked(api);
const at = { x: 0, y: 0 };
const make = (kind: (typeof FW3_KINDS)[number]) => newNode(kind, 'n', at, 'offline/test');

describe('the new node kinds', () => {
  it('start as a node the contract accepts, with a card, a summary and ports', () => {
    for (const kind of FW3_KINDS) {
      const n = make(kind);
      expect(FlowNode.safeParse(n).success, kind).toBe(true);
      expect(KINDS[kind], kind).toBeDefined();
      expect(nodeSummary(n).length, kind).toBeGreaterThan(0);
      expect(RUNNABLE_KINDS, kind).toContain(kind);
      expect(NODE_TIMEOUTS[kind], kind).toBeDefined();
    }
  });

  it('copy rules: sentence case names, no em dashes', () => {
    for (const kind of FW3_KINDS) {
      const k = KINDS[kind];
      expect(`${k.name} ${k.blurb}`, kind).not.toMatch(/\u2014|–/);
      expect(k.name[0], kind).toBe((k.name[0] as string).toUpperCase());
      expect(k.name.slice(1), kind).not.toMatch(/\b[A-Z][a-z]+ [A-Z][a-z]/);
    }
  });

  it('have ports that match how they route', () => {
    expect(outputPorts(make('classifier'))).toEqual(['yes', 'no']);
    expect(outputPorts(make('cost_guard'))).toEqual(['ok', 'over']);
    expect(outputPorts(make('foreach'))).toEqual(['body', 'done']);
    expect(outputPorts(make('http'))).toEqual(['out']);
  });
});

describe('the inspector says what is wrong as you type', () => {
  const withParams = (kind: (typeof FW3_KINDS)[number], params: Record<string, unknown>) => {
    const n = make(kind);
    return { ...n, params: { ...(n.params as object), ...params } } as ReturnType<typeof make>;
  };
  const texts = (n: ReturnType<typeof make>) => problemsOf(n).map((p) => p.text);

  it('http: an empty or odd address, and a key in a header', () => {
    expect(texts(make('http'))).toContain('Fill in the address to call.');
    expect(texts(withParams('http', { url: 'ftp://x' }))).toContain(
      'The address should start with https:// or http://.',
    );
    expect(texts(withParams('http', { url: 'https://x.test', headers: { Authorization: 'x' } }))[0]).toMatch(
      /Authorization header is saved in the flow/,
    );
    expect(problemsOf(withParams('http', { url: 'https://x.test/{{input}}' }))).toEqual([]);
  });

  it('code, extract, classifier, variables and notify', () => {
    expect(texts(withParams('code', { source: '  ' }))).toContain('Write the Python this step runs.');
    expect(
      texts(
        withParams('extract', {
          fields: [
            { name: 'a', type: 'string', description: '', required: true },
            { name: 'a', type: 'number', description: '', required: true },
          ],
        }),
      ),
    ).toContain('Two fields are called a.');
    expect(
      texts(
        withParams('classifier', {
          labels: [
            { label: 'x', when: '' },
            { label: 'x', when: '' },
          ],
        }),
      ),
    ).toContain('Two classes have the same name.');
    expect(texts(withParams('classifier', { default_label: 'nope' }))[0]).toMatch(/not one of the classes/);
    expect(
      texts(
        withParams('variables', {
          values: [
            { name: 'a b', value: '' },
            { name: 'ok', value: '' },
          ],
        }),
      )[0],
    ).toMatch(/needs a name of letters/);
    expect(texts(withParams('notify', { title: ' ' }))).toContain('Give the notification a title.');
  });

  it('a Claude Code step with a model that is not Claude Code is a warning, not an error', () => {
    const p = problemsOf(make('claude_code')).find((x) => /Claude Code model/.test(x.text));
    expect(p?.level).toBe('warning');
  });

  it('a time limit over the kind’s cap is explained', () => {
    const n = { ...make('http'), timeout_s: 999 } as ReturnType<typeof make>;
    expect(texts(n).join(' ')).toMatch(/at most 120 seconds/);
  });
});

describe('a step waiting on you', () => {
  beforeEach(() => useEditor.getState().startLive('run1'));

  it('reads the node from the call id', () => {
    expect(nodeOfCall('flow-fetch:0')).toBe('fetch');
    expect(nodeOfCall('flow-ask-review:0')).toBe('review');
    expect(nodeOfCall('flow-model_1:2:0')).toBe('model_1');
    expect(nodeOfCall('call_9')).toBeNull();
  });

  it('goes amber while it waits at the gate and back to running when answered', () => {
    const on = (e: Record<string, unknown>) =>
      useEditor.getState().onEvent({ seq: 1, at: '', ...e } as never);
    on({
      type: 'flow.node.started',
      message_id: 'm',
      node_id: 'fetch',
      kind: 'http',
      label: null,
      model_id: null,
      from: [],
    });
    on({
      type: 'approval.required',
      approval_id: 'a',
      tool: 'http_request',
      action: 'http.request',
      resource: 'x',
      tier: 'gated',
      call_id: 'flow-fetch:0',
      args_preview: {},
      suggestions: [],
    });
    expect(useEditor.getState().live?.nodes.fetch?.status).toBe('waiting');
    on({ type: 'tool.result', call_id: 'flow-fetch:0', ok: true, preview: '' });
    expect(useEditor.getState().live?.nodes.fetch?.status).toBe('running');
  });

  it('ignores a call that is not a flow step', () => {
    const on = (e: Record<string, unknown>) =>
      useEditor.getState().onEvent({ seq: 1, at: '', ...e } as never);
    on({
      type: 'flow.node.started',
      message_id: 'm',
      node_id: 'fetch',
      kind: 'http',
      label: null,
      model_id: null,
      from: [],
    });
    on({
      type: 'approval.required',
      approval_id: 'a',
      tool: 't',
      action: 'a',
      resource: 'x',
      tier: 'gated',
      call_id: 'call_1',
      args_preview: {},
      suggestions: [],
    });
    expect(useEditor.getState().live?.nodes.fetch?.status).toBe('running');
  });
});

const tpl = (
  id: string,
  name: string,
  category: FlowTemplate['category'],
  extra: Partial<FlowTemplate> = {},
): FlowTemplate => ({
  id,
  name,
  description: `${name} does one thing well.`,
  category,
  needs: [],
  graph: {
    nodes: [
      { id: 'input', kind: 'input', position: at, params: {} },
      { id: 'output', kind: 'output', position: { x: 300, y: 0 }, params: { template: '' } },
    ],
    edges: [{ id: 'e', from: 'input', to: 'output' }],
    settings: { max_steps: 24, cost_cap_usd: 0.25, timeout_s: 600, show_teamwork: 'collapsed' },
  },
  ...extra,
});

const Wrap = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <Tooltip.Provider>{children}</Tooltip.Provider>
  </QueryClientProvider>
);

describe('the template gallery', () => {
  beforeEach(() => {
    queryClient.clear();
    mocked.get.mockReset();
    mocked.post.mockReset();
    mocked.get.mockImplementation(async (path: string) => {
      if (path === '/flows/templates')
        return {
          items: [
            tpl('tpl_a', 'Research brief', 'research', { needs: ['Web search'], sample: 'What changed?' }),
            tpl('tpl_b', 'Code review', 'code', {
              substitutes: 'Your main model stands in for the strongest one.',
              sample: 'def f(): pass',
            }),
          ],
        };
      return { items: [] };
    });
  });

  const open = () =>
    render(
      <Wrap>
        <NewFlowDialog
          open
          onOpenChange={() => undefined}
          scope="workspace"
          scopeRef={null}
          defaultName="New flow"
          activate={false}
          onCreated={() => undefined}
        />
      </Wrap>,
    );

  it('filters by use and by search', async () => {
    open();
    await screen.findByText('Research brief');
    expect(screen.getByText('Code review')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Code' }));
    expect(screen.queryByText('Research brief')).toBeNull();
    expect(screen.getByText('Code review')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByLabelText('Search flows'), { target: { value: 'web search' } });
    expect(screen.getByText('Research brief')).toBeTruthy();
    expect(screen.queryByText('Code review')).toBeNull();
  });

  it('says what the chosen template needs and what stands in for a model you lack', async () => {
    open();
    await screen.findByText('Research brief');
    fireEvent.click(screen.getByRole('radio', { name: /Research brief/ }));
    expect(await screen.findByText(/Web search/, { selector: 'p' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Code review/ }));
    expect(await screen.findByText('Your main model stands in for the strongest one.')).toBeTruthy();
  });

  it('runs the sample on the offline test model and shows what came back', async () => {
    mocked.post.mockResolvedValue({
      template_id: 'tpl_a',
      message: 'What changed?',
      answer: 'A short brief.',
      cost_usd: 0,
      steps: [{ node_id: 'a', kind: 'model', label: null, status: 'done' }],
    });
    open();
    await screen.findByText('Research brief');
    fireEvent.click(screen.getByRole('radio', { name: /Research brief/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Try the sample/ }));
    await waitFor(() => expect(screen.getByText('A short brief.')).toBeTruthy());
    expect(mocked.post).toHaveBeenCalledWith('/flows/templates/tpl_a/sample', {});
    expect(screen.getByText(/1 steps ran/)).toBeTruthy();
  });

  it('says what to do when the sample cannot run', async () => {
    mocked.post.mockRejectedValue(new Error('down'));
    open();
    await screen.findByText('Research brief');
    fireEvent.click(screen.getByRole('radio', { name: /Research brief/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Try the sample/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
