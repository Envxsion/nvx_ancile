/**
 * PV2a: a private notebook never routes to a plan. Plans are cloud: the fabric leaves Claude's plan out of
 * a private notebook's chain (only this computer and your network answer), and an engine that carries a
 * plan is refused by the notebook's scope before anything runs. Offline only.
 */
import { describe, expect, it } from 'vitest';
import { selectEngine } from '../../src/engines/select';
import { checkEngineAllowed, resolveScope } from '../../src/scopes/resolve';
import { ids, llama, world } from './world';

describe('a private notebook never uses a plan', () => {
  it('the fabric keeps Claude’s plan out of a private chain, and a local model answers', async () => {
    const { registry } = await world({ chain: ['claude-code/sonnet', 'ollama/llama3.3:70b'] });
    const open = registry.route('chat.default', null);
    expect(ids(open.chain)[0]).toBe('claude-code/sonnet');
    const priv = registry.route('chat.default', null, { local: true });
    expect(ids(priv.chain)).toEqual([llama.id]);
    expect(priv.chain.every((m) => m.provider !== 'claude_code')).toBe(true);
  });

  it('an engine that carries a plan is refused by the private notebook’s scope', () => {
    for (const engine of ['kimi', 'qwen', 'codex', 'copilot', 'cursor']) {
      const sel = selectEngine({ settings: { model: `acp/${engine}` } } as never, null, {
        registry: { get: () => undefined, chain: () => [] },
      });
      expect(sel).toMatchObject({ engine: 'acp', local: false });
      const scope = resolveScope({
        notebookId: 'nb',
        threadId: 'th',
        private: true,
        notebook: null,
        thread: null,
      });
      expect(
        checkEngineAllowed(scope, { engine: sel.engine, modelId: sel.checkModel, local: sel.local }),
      ).toMatchObject({
        ok: false,
        code: 'scope.private_notebook',
      });
    }
  });
});
