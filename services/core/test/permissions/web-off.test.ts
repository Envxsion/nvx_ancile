/**
 * ------------------------------------------------------------------
 *  Title    |  Web search Off means off, for NVX Ancile's own tools too
 *  Ref      |  NW1 · docs/search.md (Off means off) · docs/errors.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  With "Web search in answers" Off for a thread (its own
 *           |  value, its notebook's, or everywhere), web_search and
 *           |  read_page are not offered to it, and a call to one that
 *           |  is made anyway is refused by the permission gate with
 *           |  words that say web search is off and where to turn it
 *           |  on. A thread's own value beats the wider ones either
 *           |  way. Other tools, and the fact-check's lookups, are
 *           |  not touched. A setting that cannot be read refuses.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { offerSplit } from '../../src/conductor/tool-offer';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { type DecisionResult, refusalForModel } from '../../src/permissions/decide';
import { createGate, FACTCHECK_WEB_TOOL, type GateRequest } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { bindWebMode, WEB_TOOL_NAMES, webIsOff } from '../../src/search/web-mode';
import type { ToolSpec } from '../../src/tools/registry';

const scope: EffectiveScope = {
  notebook_id: 'nbk_1',
  thread_id: 'thr_1',
  private: false,
  scope: { ...DEFAULT_SCOPE },
  provenance: {} as never,
  clamped: [],
  tool_presets: [],
};

const gate = () =>
  createGate({
    policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax('balanced')),
    store: new MemoryPermissionStore(),
    workspaceRoot: '/workspace',
    scopes: { effective: async () => scope },
  });

const call = (tool: string, action: string, resource: string, args: unknown = {}): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  action,
  resource,
  toolTier: 'gated',
  destructive: false,
  scope: { threadId: 'thr_1', notebookId: 'nbk_1', workspaceId: 'wsp_1' },
  runId: 'run_1',
  traceId: 't',
  tool,
  args,
});
const search = () => call('web_search', 'web.search', 'web:search/everest', { query: 'everest' });
const read = () =>
  call('read_page', 'web.fetch', 'http:https://example.org/a', { url: 'https://example.org/a' });

/** The documents the setting is stored in: `web.search` for everywhere, the thread, the notebook. */
function store(v: { everywhere?: string; notebook?: string; thread?: string; broken?: string[] }) {
  const doc = (x: string | undefined) => ({ values: x === undefined ? {} : { 'web.search': x } });
  bindWebMode({
    get: async (s: string) => {
      if (v.broken?.some((b) => s.startsWith(b))) throw new Error('settings are down');
      return s.startsWith('thread:')
        ? doc(v.thread)
        : s.startsWith('notebook:')
          ? doc(v.notebook)
          : doc(v.everywhere);
    },
  });
}

beforeEach(() => bindWebMode(null));
afterEach(() => bindWebMode(null));

const refused = (d: DecisionResult) => {
  if (d.outcome !== 'deny') throw new Error(`expected a refusal, got ${d.outcome}`);
  return d;
};

describe('the gate, with web search Off', () => {
  it('refuses web_search and read_page, and says so where the person can turn it on', async () => {
    store({ everywhere: 'off' });
    for (const req of [search(), read()]) {
      const d = refused(await gate().check(req));
      expect(d).toMatchObject({ via: 'scope', code: 'scope.web_search_off', policyId: 'scope.web_search' });
      expect(d.reason).toContain('Web search is off for this thread');
      expect(d.reason).toContain('Settings, under Web search in answers');
      expect(d.reason).toContain('quick settings');
      // What the model is told: a setting, not something to approve.
      expect(refusalForModel(d)).toMatch(/This is a setting, not something to approve/);
      expect(refusalForModel(d)).not.toMatch(/scope editor/);
    }
  });

  it('refuses a call that was approved before it was turned off, when it is checked again to run', async () => {
    store({ everywhere: 'off' });
    expect(await gate().recheck(search())).toMatchObject({ code: 'scope.web_search_off' });
  });

  it('the thread’s own value beats its notebook’s, and the notebook’s beats everywhere', async () => {
    store({ everywhere: 'native', notebook: 'off' });
    expect(refused(await gate().check(search())).code).toBe('scope.web_search_off');
    store({ everywhere: 'native', notebook: 'off', thread: 'ancile' });
    expect((await gate().check(search())).outcome).toBe('ask'); // a chat web search asks under Balanced
    store({ everywhere: 'off', thread: 'ancile' });
    expect((await gate().check(search())).outcome).toBe('ask');
    store({ everywhere: 'ancile', thread: 'off' });
    expect(refused(await gate().check(read())).code).toBe('scope.web_search_off');
  });

  it('lets every other setting through to the usual decision', async () => {
    for (const v of ['native', 'ancile'])
      for (const req of [search(), read()]) {
        store({ everywhere: v });
        expect((await gate().check(req)).outcome).toBe('ask');
      }
  });

  it('touches nothing else: not another tool, not the fact-check’s lookups', async () => {
    store({ everywhere: 'off' });
    const list = { ...call('fs_list', 'fs.list', 'fs:/workspace', {}), toolTier: 'auto' as const };
    expect((await gate().check(list)).outcome).toBe('allow');
    const factcheck = call(FACTCHECK_WEB_TOOL, 'web.search', 'web:search/a claim', { query: 'a claim' });
    expect((await gate().check(factcheck)).outcome).not.toBe('deny');
    // A tool of a connected server that happens to be called web_search is that server's, with its own rules.
    const mcp = call('github__web_search', 'mcp.github.web_search', 'mcp:github/web_search', {});
    expect((await gate().check(mcp)).outcome).not.toBe('deny');
  });

  it('refuses when the setting cannot be read, and says that, not that it is off', async () => {
    store({ everywhere: 'native', broken: ['everywhere'] });
    const d = refused(await gate().check(search()));
    expect(d.code).toBe('scope.web_search_off');
    expect(d.reason).toContain('could not read the Web search setting');
    expect(d.reason).not.toContain('is off');
  });

  it('refuses nothing before the setting is bound (a test, the first moments of start)', async () => {
    expect((await gate().check(search())).outcome).toBe('ask');
  });
});

describe('the tools offered to a thread', () => {
  const spec = (name: string, kind: 'builtin' | 'mcp' = 'builtin'): ToolSpec =>
    ({
      name,
      description: name,
      inputSchema: { type: 'object' },
      action: 'x.y',
      tier: 'auto',
      destructive: false,
      source: kind === 'mcp' ? { kind: 'mcp', server: 'github' } : { kind: 'builtin' },
      resource: () => 'x',
      execute: async () => null,
    }) as unknown as ToolSpec;
  const all = [spec('fs_list'), spec('web_search'), spec('read_page'), spec('web_search', 'mcp')];
  const names = (o: ReturnType<typeof offerSplit>) => o.offered.map((t) => `${t.source.kind}:${t.name}`);

  it('leaves out web_search and read_page when web search is Off for the thread, and nothing else', () => {
    expect(WEB_TOOL_NAMES).toEqual(['web_search', 'read_page']);
    expect(names(offerSplit(all, { hasRepos: true, webOff: true }))).toEqual([
      'builtin:fs_list',
      'mcp:web_search',
    ]);
  });

  it('offers them otherwise', () => {
    expect(names(offerSplit(all, { hasRepos: true, webOff: false }))).toEqual(
      names(offerSplit(all, { hasRepos: true })),
    );
    expect(names(offerSplit(all, { hasRepos: true }))).toContain('builtin:web_search');
  });

  it('reads Off from the thread, its notebook or everywhere, and an unreadable setting leaves the tools in', async () => {
    store({ everywhere: 'off' });
    expect(await webIsOff({ threadId: 'thr_1', notebookId: 'nbk_1' })).toBe(true);
    store({ everywhere: 'off', notebook: 'native' });
    expect(await webIsOff({ threadId: 'thr_1', notebookId: 'nbk_1' })).toBe(false);
    expect(await webIsOff({ threadId: 'thr_2', notebookId: null })).toBe(true);
    store({ everywhere: 'off', broken: ['everywhere'] });
    expect(await webIsOff({ threadId: 'thr_1', notebookId: 'nbk_1' })).toBe(false);
  });
});
