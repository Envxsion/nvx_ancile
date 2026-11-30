/**
 * ------------------------------------------------------------------
 *  Title    |  Helper models never see a private scope's text off this computer
 *  Ref      |  docs/privacy.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Branch compare, merge, suggestions, titles and summaries
 *           |  carry a thread's text to a helper model. For a private
 *           |  thread, or one whose scope cannot be read, only a model
 *           |  on this computer may answer, and with none the call is
 *           |  refused. Held at every caller, in runUtility, and in the
 *           |  gateway under both.
 *  How      |  A real Gateway over a client that records which model it
 *           |  was asked. The registry is the worst case: it hands over a
 *           |  hosted model whatever it is asked (a routing that forgot).
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { EffectiveScope, ModelConfig } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { Gateway } from '../../src/gateway/gateway';
import type { ModelRegistry } from '../../src/gateway/registry';
import type { ModelClient } from '../../src/gateway/types';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import type { MemoryBranchStore } from '../../src/threads/branches';
import { compactPath } from '../../src/threads/compact';
import { compareBranches } from '../../src/threads/compare';
import { mergeBranches } from '../../src/threads/merge';
import type { MessageRecord, ThreadRecord } from '../../src/threads/repo';
import { branchSuggester } from '../../src/threads/suggest';
import { threadNamer } from '../../src/threads/title';
import { runUtility } from '../../src/threads/utility';
import { fakeModel } from '../gateway/fake-provider';

const PROMPTS = resolve(import.meta.dirname, '../../../../prompts');
const CODE = 'privacy.helper_needs_local';

const cloud: ModelConfig = {
  id: 'cloud/big',
  provider: 'anthropic',
  provider_model: 'big',
  display_name: 'Big',
  via: 'direct',
  family: 'c',
  context_window: 32_000,
  max_output: 4_096,
  capabilities: [],
  price: { input_per_mtok: 1, output_per_mtok: 1 },
  enabled: true,
};
const here = fakeModel('here', 'echo');

const scopeOf = (priv: boolean): EffectiveScope => ({ private: priv, scope: DEFAULT_SCOPE }) as never;
const PRIVATE = { effective: async () => scopeOf(true) };
const OPEN = { effective: async () => scopeOf(false) };
const BROKEN = {
  effective: async (): Promise<EffectiveScope> => {
    throw new Error('the scope store is down');
  },
};

/** Which models a call really reached, for a registry that offers `chain` whatever it is asked. */
function world(chain: ModelConfig[], reply: string, scopes: UtilityScopes) {
  const asked: string[] = [];
  const client: ModelClient = {
    async *stream(model) {
      asked.push(model.id);
      yield { type: 'text', delta: reply };
      yield { type: 'finish', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  const gateway = new Gateway({ client });
  const registry = { chain: () => chain } as unknown as ModelRegistry;
  return { asked, deps: { gateway, registry, promptsDir: PROMPTS, scopes } };
}
type UtilityScopes = { effective: () => Promise<EffectiveScope> } | undefined;

const msg = (id: string, parent: string | null, role: 'user' | 'assistant', text: string): MessageRecord => ({
  id,
  thread_id: 'thr_1',
  parent_id: parent,
  role,
  parts: [{ type: 'text', text }],
  model_id: null,
  requested_model_id: null,
  status: 'complete',
  edit_of_id: null,
  provenance: {},
  usage: null,
  run_id: null,
  trace_id: 'x',
  created_at: '2026-10-07T00:00:00Z',
});
/** A fork: m1 -> m2 -> (a3 | b3). */
const FORK = [
  msg('m1', null, 'user', 'Plan the pump replacement budget'),
  msg('m2', 'm1', 'assistant', 'Here is a plan with three phases'),
  msg('a3', 'm2', 'user', 'Take the cheap route'),
  msg('b3', 'm2', 'user', 'Take the fast route'),
];
const THREAD = {
  id: 'thr_1',
  notebook_id: 'nbk_1',
  title: 'Pumps',
  title_source: 'auto',
  settings: {},
} as unknown as ThreadRecord;

const COMPARISON = '{"summary":"s","differences":[],"better_for":{"a":"x","b":"y"}}';

/** Each caller, run against one world; what it did is read from `asked` and its own result. */
const callers: {
  name: string;
  reply: string;
  run: (deps: ReturnType<typeof world>['deps']) => Promise<unknown>;
}[] = [
  {
    name: 'compare',
    reply: COMPARISON,
    run: (deps) =>
      compareBranches(deps, {
        threadId: 'thr_1',
        notebookId: 'nbk_1',
        messages: FORK,
        summaries: [],
        a: 'a3',
        b: 'b3',
      }),
  },
  {
    name: 'merge',
    reply: 'One combined answer',
    run: (deps) => {
      let n = 0;
      const repo = {
        createThread: async (t: { id: string }) => ({ ...t, notebook_id: 'nbk_1' }),
        insertMessage: async () => ({ id: `x${n++}` }),
        updateMessage: async () => undefined,
        patchThread: async () => undefined,
      };
      return mergeBranches(
        { ...deps, repo: repo as never },
        {
          thread: THREAD,
          messages: FORK,
          req: {
            thread_id: 'thr_1',
            a: 'a3',
            b: 'b3',
            strategy: 'synthesize',
            picks: [],
            task_state: 'none',
          } as never,
          traceId: 'trc',
        },
      );
    },
  },
  {
    name: 'suggestion',
    reply: '{"shift":true,"confidence":0.9,"new_topic":"Pumps","reason":"new"}',
    run: async (deps) => {
      const q = (i: number, t: string) => msg(`u${i}`, i ? `u${i - 1}` : null, 'user', t);
      const all = [
        q(0, 'alpha bravo charlie delta echo'),
        q(1, 'foxtrot golf hotel india juliet'),
        q(2, 'kilo lima mike november oscar'),
        q(3, 'papa quebec romeo sierra tango uniform'),
      ];
      const repo = { messages: async () => all };
      await branchSuggester({ ...deps, repo: repo as never })(THREAD, 'u3');
    },
  },
  {
    name: 'title',
    reply: '{"title":"Pump budget"}',
    run: async (deps) => {
      const repo = {
        messages: async () => [msg('m1', null, 'user', 'Plan the pump replacement budget')],
        getThread: async () => ({ title_source: 'auto' }),
        patchThread: async () => undefined,
      };
      const jobs = { choice: () => ({ kind: 'tier', tier: 'fast' }) };
      const fresh = { ...THREAD, title: 'New thread' } as never;
      await threadNamer({ ...deps, repo: repo as never, jobs: jobs as never })(fresh, 'm1');
    },
  },
  {
    name: 'summary',
    reply: 'A short summary.',
    run: (deps) => {
      const chain: MessageRecord[] = [];
      for (let i = 1; i <= 7; i++)
        chain.push(
          msg(`s${i}`, i === 1 ? null : `s${i - 1}`, i % 2 ? 'user' : 'assistant', `thing ${i} `.repeat(20)),
        );
      const branches = {
        summaries: async () => [],
        addSummary: async (s: object) => ({ ...s, created_at: 'now' }),
      } as unknown as MemoryBranchStore;
      return compactPath({ ...deps, branches }, { threadId: 'thr_1', messages: chain, headId: 's7' });
    },
  },
];

describe.each(callers)('$name for a thread that may not leave this computer', (c) => {
  it('never reaches a hosted model: with only a hosted model, nothing is asked', async () => {
    const w = world([cloud], c.reply, PRIVATE);
    // A merge says so; the others fall back to something computed, or do nothing.
    if (c.name === 'merge') await expect(c.run(w.deps)).rejects.toMatchObject({ code: CODE });
    else await c.run(w.deps);
    expect(w.asked).toEqual([]);
  });

  it('uses only the model on this computer when both are offered', async () => {
    const w = world([cloud, here], c.reply, PRIVATE);
    await c.run(w.deps);
    expect(w.asked).toEqual([here.id]);
  });

  it('counts a scope it cannot read as private', async () => {
    const w = world([cloud, here], c.reply, BROKEN);
    await c.run(w.deps);
    expect(w.asked).toEqual([here.id]);
  });

  it('counts a missing scope reader as private', async () => {
    const w = world([cloud, here], c.reply, undefined);
    await c.run(w.deps);
    expect(w.asked).toEqual([here.id]);
  });

  it('still uses the hosted model for a thread that is not private', async () => {
    const w = world([cloud, here], c.reply, OPEN);
    await c.run(w.deps);
    expect(w.asked).toEqual([cloud.id]);
  });
});

describe('runUtility, called without any private marker', () => {
  const call = (deps: ReturnType<typeof world>['deps'], scope: Parameters<typeof runUtility>[1]['scope']) =>
    runUtility(deps, { promptId: 'threads.title', fallback: 'x', vars: {}, scope });

  it('is forced to a model on this computer when the scope turns out private', async () => {
    const w = world([cloud, here], 'ok', PRIVATE);
    const r = await call(w.deps, { threadId: 'thr_1', notebookId: 'nbk_1' });
    expect(r?.modelId).toBe(here.id);
    expect(w.asked).toEqual([here.id]);
  });

  it('is refused, with words a person can read, when no model on this computer exists', async () => {
    const w = world([cloud], 'ok', PRIVATE);
    const err = await call(w.deps, { threadId: 'thr_1', notebookId: 'nbk_1' }).catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: CODE,
      status: 403,
      title: 'This notebook is private, so this needs a model on this computer',
    });
    expect(w.asked).toEqual([]);
  });

  it('refuses when routing itself found nothing on this computer, in the same words', async () => {
    const w = world([cloud], 'ok', PRIVATE);
    const { AncileError } = await import('@nvx/contracts');
    (w.deps.registry as unknown as { chain: () => never }).chain = () => {
      throw new AncileError({
        code: 'scope.private_notebook',
        title: 't',
        hint: 'h',
        status: 403,
        errorClass: 'permanent',
      });
    };
    await expect(call(w.deps, { threadId: 'thr_1', notebookId: 'nbk_1' })).rejects.toMatchObject({
      code: CODE,
    });
  });

  it('counts a scope with no thread and no notebook to ask about as private', async () => {
    const w = world([cloud], 'ok', OPEN);
    await expect(call(w.deps, { threadId: null, notebookId: null })).rejects.toMatchObject({ code: CODE });
    expect(w.asked).toEqual([]);
  });

  it('keeps a caller’s own private answer: true is never loosened by an open scope', async () => {
    const w = world([cloud], 'ok', OPEN);
    await expect(call(w.deps, { private: true })).rejects.toMatchObject({ code: CODE });
  });
});

describe('the gateway, under every helper call', () => {
  const req = { messages: [{ role: 'user' as const, content: 'private words' }] };
  const run = async (chain: ModelConfig[], priv: boolean) => {
    const w = world(chain, 'ok', OPEN);
    for await (const _ of w.deps.gateway.stream(
      chain,
      req,
      AbortSignal.timeout(5_000),
      priv ? { private: true } : {},
    ));
    return w.asked;
  };

  it('leaves a hosted model out of a chain marked private', async () => {
    expect(await run([cloud, here], true)).toEqual([here.id]);
  });

  it('refuses a private call when only a hosted model is offered, before anything is sent', async () => {
    const w = world([cloud], 'ok', OPEN);
    const walk = async () => {
      for await (const _ of w.deps.gateway.stream([cloud], req, AbortSignal.timeout(5_000), {
        private: true,
      }));
    };
    await expect(walk()).rejects.toMatchObject({ code: CODE });
    expect(w.asked).toEqual([]);
  });

  it('does nothing to a call that is not marked', async () => {
    expect(await run([cloud, here], false)).toEqual([cloud.id]);
  });
});
