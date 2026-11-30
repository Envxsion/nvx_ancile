/**
 * ------------------------------------------------------------------
 *  Title    |  The flow template gallery
 *  Ref      |  ROADMAP FW4 · spec FW34
 *  ID       |  core/test/flows
 * ------------------------------------------------------------------
 *  Purpose  |  About thirty templates, each one valid as built and
 *           |  running end to end on the offline test model, with a
 *           |  description, what it needs and a sample message; the
 *           |  ones that name a model you may not have say what
 *           |  stands in; none needs a Pro node.
 *  How      |  The real executor in dry-run (mock) mode over the real
 *           |  offline provider, so nothing is paid for or sent.
 * ------------------------------------------------------------------
 */

import type { FlowTemplate, ModelConfig } from '@nvx/contracts';
import { FLOW_TOOL_NAMES, TEMPLATE_CATEGORIES } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { executeFlow, type FlowRuntime, initialFlowState } from '../../src/flows/execute';
import { templates } from '../../src/flows/templates';
import { validateFlow } from '../../src/flows/validate';
import { FakeProvider, OFFLINE_MODELS } from '../../src/gateway/fake';

const MODELS = { main: 'm/main', cheap: 'm/cheap', deep: 'm/deep' };
const KNOWN_TOOLS = new Set([
  ...FLOW_TOOL_NAMES,
  'web_search',
  'read_page',
  'python_run',
  'fs_read',
  'git_diff',
  'git_log',
  'image_generate',
]);
const priced = (id: string): ModelConfig =>
  ({
    id,
    display_name: id,
    context_window: 100_000,
    max_output: 4_000,
    price: { input_per_mtok: 1, output_per_mtok: 4 },
    provider: 'x',
    via: 'direct',
  }) as never;
const test = OFFLINE_MODELS[0] as ModelConfig;

const all = (over: Partial<typeof MODELS & { local: string; claudeCode: string }> = {}) =>
  templates({ ...MODELS, ...over });

function validateDeps(known: string[]) {
  return {
    model: (id: string) => (known.includes(id) ? priced(id) : undefined),
    status: () => 'ready' as const,
    tool: (n: string) => KNOWN_TOOLS.has(n),
    flowExists: () => false,
  };
}

async function sampleRun(t: FlowTemplate) {
  const provider = new FakeProvider();
  const state = initialFlowState({ id: t.id, name: t.name, version: 1, scope: 'workspace', ...t.graph });
  const rt: FlowRuntime = {
    signal: new AbortController().signal,
    input: {
      text: t.sample ?? '',
      threadId: null,
      notebookId: 'nb',
      notebookTitle: null,
      workspaceId: 'w',
      messageId: 'm',
      hasAttachment: false,
      branchDepth: 1,
    },
    model: (id) => priced(id),
    contextFor: () => ({ conversation: async () => [], sources: async () => '', memory: async () => '' }),
    call: async (chain, req, onDelta) => {
      let text = '';
      for await (const c of provider.stream(chain[0] as ModelConfig, req, new AbortController().signal))
        if (c.type === 'text') {
          text += c.delta;
          onDelta('text', c.delta);
        }
      return { text, reasoning: '', modelId: test.id, tokensIn: 10, tokensOut: 10, costUsd: 0 };
    },
    retrieve: async () => '[1] A passage from your sources.',
    factcheck: async () => ({ confidence: 0.9, summary: 'Supported.' }),
    loadFlow: async () => undefined,
    emit: async () => undefined,
    speak: () => undefined,
    setAnswer: async () => undefined,
    save: async () => undefined,
    mock: { models: [test] },
  };
  const out = await executeFlow(state, rt);
  return { state, out };
}

describe('the gallery', () => {
  const list = all();

  it('has about thirty templates with unique ids', () => {
    expect(list.length).toBeGreaterThanOrEqual(30);
    expect(list.length).toBeLessThanOrEqual(36);
    expect(new Set(list.map((t) => t.id)).size).toBe(list.length);
  });

  it('covers every use case the plan names', () => {
    const names = list.map((t) => t.name.toLowerCase()).join('|');
    for (const want of [
      'research brief',
      'cited answer',
      'code review',
      'bug triage',
      'pr description',
      'meeting notes to actions',
      'email draft with approval',
      'translate and back-check',
      'long document summary',
      'sql from a question',
      'support reply with policy',
      'test writer that loops until green',
      'local first',
      'model vote',
      'release notes from commits',
    ])
      expect(names, want).toContain(want);
  });

  it('gives each one a description, a category, what it needs and a sample message', () => {
    for (const t of list) {
      expect(t.description.length, t.id).toBeGreaterThan(30);
      expect(TEMPLATE_CATEGORIES, t.id).toContain(t.category);
      expect(Array.isArray(t.needs), t.id).toBe(true);
      expect((t.sample ?? '').length, t.id).toBeGreaterThan(3);
    }
  });

  it('copy rules: sentence case, no em dashes', () => {
    for (const t of list) {
      expect(`${t.name} ${t.description} ${(t.needs ?? []).join(' ')}`, t.id).not.toMatch(/\u2014|–/);
      expect(t.name[0], t.id).toBe((t.name[0] as string).toUpperCase());
    }
  });

  it('uses no Pro node', () => {
    for (const t of list) expect(t.pro_nodes ?? [], t.id).toEqual([]);
  });

  it('starts every flow on a low cost cap', () => {
    for (const t of list) expect(t.graph.settings.cost_cap_usd, t.id).toBeLessThanOrEqual(0.25);
  });

  for (const t of all()) {
    it(`${t.name}: is valid as built`, () => {
      const v = validateFlow(
        t.graph,
        validateDeps([MODELS.main, MODELS.cheap, MODELS.deep, 'claude-code/sonnet']),
      );
      expect(
        v.issues.filter((i) => i.level === 'error').map((i) => `${i.code}: ${i.message}`),
        t.id,
      ).toEqual([]);
      // It shows a cost estimate for the nodes that cost something.
      expect(v.estimate.nodes, t.id).toBeDefined();
    });

    it(`${t.name}: runs end to end on the offline test model`, async () => {
      const { state, out } = await sampleRun(t);
      expect(out.kind, t.id).toBe('done');
      expect(state.stopped, t.id).toBeUndefined();
      expect(
        state.steps.filter((s) => s.status === 'failed'),
        t.id,
      ).toEqual([]);
      expect(state.steps.length, t.id).toBeGreaterThan(1);
      expect(state.answer ?? '', t.id).not.toBe('');
      expect(state.cost, t.id).toBe(0);
    });
  }
});

describe('models you may not have', () => {
  it('local first says what stands in when there is no local model, and not when there is', () => {
    const without = all().find((t) => t.id === 'tpl_local_first_escalation') as FlowTemplate;
    expect(without.substitutes).toMatch(/stands in/);
    const withLocal = all({ local: 'ollama/llama' }).find(
      (t) => t.id === 'tpl_local_first_escalation',
    ) as FlowTemplate;
    expect(withLocal.substitutes).not.toMatch(/stands in/);
    expect(JSON.stringify(withLocal.graph)).toContain('ollama/llama');
  });

  it('Claude Code says so when it is not signed in', () => {
    const t = all().find((x) => x.id === 'tpl_claude_code_task') as FlowTemplate;
    expect(t.substitutes).toMatch(/not signed in/);
    expect(t.substitutes).toMatch(/stands in/);
    const ok = all({ claudeCode: 'claude-code/opus' }).find(
      (x) => x.id === 'tpl_claude_code_task',
    ) as FlowTemplate;
    expect(ok.substitutes).toBeUndefined();
  });

  it('model vote says when it has fewer than three different models', () => {
    const same = templates({ main: 'a', cheap: 'a', deep: 'a' }).find(
      (t) => t.id === 'tpl_model_vote',
    ) as FlowTemplate;
    expect(same.substitutes).toMatch(/fewer than three/);
    expect(all().find((t) => t.id === 'tpl_model_vote')?.substitutes).toBeUndefined();
  });
});
