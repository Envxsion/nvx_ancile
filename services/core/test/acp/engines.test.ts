/**
 * ACP engines at the front door: the model id picks the engine, the scope check comes first (nothing reaches
 * an engine from a private notebook), attachments are refused in words, the run ledger takes the engine id, and
 * Stop everything counts engine turns.
 */
import {
  acpEngineOf,
  acpLedgerEngine,
  acpModelOf,
  type EffectiveScope,
  isAcpModel,
  LedgerEngine,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import { Engines } from '../../src/engines';
import { AcpEngine } from '../../src/engines/acp';
import { selectEngine } from '../../src/engines/select';
import type { Engine } from '../../src/engines/types';
import { StopAll } from '../../src/runs/stop-all';
import { resolveScope } from '../../src/scopes';
import type { ThreadRecord } from '../../src/threads/repo';

const registry = { get: () => undefined, chain: () => [] } as never;
const thread = (settings: ThreadRecord['settings'] = {}, notebook: string | null = null) =>
  ({ id: 'thr_1', workspace_id: 'w', notebook_id: notebook, settings }) as ThreadRecord;
const scope = (priv: boolean, patch: Partial<EffectiveScope['scope']> = {}) =>
  resolveScope({ notebookId: 'nb', threadId: 'thr_1', private: priv, notebook: patch, thread: null });

const stub = (id: string): Engine & { started: number } => ({
  id,
  kind: id,
  displayName: id,
  modelPrefix: null,
  started: 0,
  capabilities: () => ({
    streaming: true,
    tools: true,
    images: false,
    own_context: false,
    context_window: null,
  }),
  status: async () => ({ available: true, reason: null }),
  async start(t) {
    this.started++;
    return {
      run_id: 'run_1',
      user_message_id: 'msg_u',
      assistant_message_id: 'msg_a',
      model_id: t.requestedModelId,
    };
  },
});

describe('model ids', () => {
  it('reads the engine and its own model name out of acp/<id>:<model>', () => {
    expect(isAcpModel('acp/deepseek')).toBe(true);
    expect(isAcpModel('claude-code/opus')).toBe(false);
    expect(acpEngineOf('acp/deepseek:flash')).toBe('deepseek');
    expect(acpModelOf('acp/deepseek:flash')).toBe('flash');
    expect(acpModelOf('acp/deepseek')).toBeNull();
    expect(acpEngineOf('openai/gpt-5')).toBeNull();
    expect(acpLedgerEngine('deepseek')).toBe('acp:deepseek');
  });

  it('is a value the run ledger accepts', () => {
    expect(LedgerEngine.safeParse(acpLedgerEngine('deepseek')).success).toBe(true);
    expect(LedgerEngine.safeParse('acp:').success).toBe(false);
    expect(LedgerEngine.safeParse('gateway').success).toBe(true);
  });
});

describe('choosing an ACP engine', () => {
  it('picks the engine from the model id, in a thread bound to Claude Code or not', () => {
    const bound = { claude_code: { session_id: 'S', cwd: '/c/app', last_uuid: null, synced_at: '' } };
    for (const t of [thread(), thread(bound)])
      expect(selectEngine(t, 'acp/deepseek', { registry })).toMatchObject({
        engine: 'acp',
        mode: 'acp',
        engineModel: 'acp/deepseek',
        local: false,
      });
    // A thread that remembers the model picks it with no model asked for.
    expect(selectEngine(thread({ model: 'acp/deepseek' }), null, { registry })).toMatchObject({
      engine: 'acp',
    });
  });

  it('is sent to the ACP engine, and never from a private notebook', async () => {
    const gw = stub('gateway');
    const acp = stub('acp');
    const engines = new Engines({
      registry,
      gateway: gw,
      claudeCode: stub('claude_code'),
      acp,
      scopeOf: async () => scope(false),
    });
    const ok = await engines.send(thread(), {
      text: 'hi',
      parentId: undefined,
      model: 'acp/deepseek',
      idempotencyKey: 'k-0000001',
    });
    expect(ok).toMatchObject({ engine: 'acp', model_id: 'acp/deepseek' });
    expect([acp.started, gw.started]).toEqual([1, 0]);

    const priv = new Engines({
      registry,
      gateway: gw,
      claudeCode: stub('claude_code'),
      acp,
      scopeOf: async () => scope(true),
    });
    await expect(
      priv.send(thread({}, 'nb'), {
        text: 'hi',
        parentId: undefined,
        model: 'acp/deepseek',
        idempotencyKey: 'k-0000002',
      }),
    ).rejects.toMatchObject({ code: 'scope.private_notebook' });
    expect(acp.started).toBe(1);
  });

  it('respects a scope that does not list engines', async () => {
    const acp = stub('acp');
    const engines = new Engines({
      registry,
      gateway: stub('gateway'),
      claudeCode: stub('claude_code'),
      acp,
      scopeOf: async () => scope(false, { engines: ['gateway_cloud'] }),
    });
    await expect(
      engines.send(thread(), {
        text: 'hi',
        parentId: undefined,
        model: 'acp/deepseek',
        idempotencyKey: 'k-0000003',
      }),
    ).rejects.toMatchObject({ code: 'scope.engine_not_allowed' });
    expect(acp.started).toBe(0);
  });

  it('says so plainly when files are attached', async () => {
    const engines = new Engines({
      registry,
      gateway: stub('gateway'),
      claudeCode: stub('claude_code'),
      acp: stub('acp'),
      scopeOf: async () => scope(false),
      attachments: { partsFor: () => [], release: () => undefined },
    });
    await expect(
      engines.send(thread(), {
        text: 'hi',
        parentId: undefined,
        model: 'acp/deepseek',
        attachmentIds: ['att_1'],
        idempotencyKey: 'k-0000004',
      }),
    ).rejects.toMatchObject({ code: 'engine.no_attachments', status: 422 });
  });

  it('is listed with the other engines, available only when one can start', async () => {
    const reg = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: '/d',
      env: { PATH: '' },
      spawn: async () => ({ code: 127, stdout: '', stderr: '', timedOut: false }),
    });
    const adapter = new AcpEngine({ live: () => null, registry: reg });
    const st = await adapter.status();
    expect(st.available).toBe(false);
    expect(st.reason).toBeTruthy();
    const engines = new Engines({
      registry,
      gateway: stub('gateway'),
      claudeCode: stub('claude_code'),
      acp: adapter,
      scopeOf: async () => scope(false),
    });
    expect((await engines.info()).map((e) => e.id)).toEqual(['gateway', 'claude_code', 'acp']);
  });
});

describe('Stop everything', () => {
  it('asks open engines to stop, and says so when one does not answer', async () => {
    const base = {
      runs: { allActive: async () => [], get: async () => undefined },
      worker: { cancel: async () => null },
      graceMs: 50,
      retryMs: 0,
    } as never;
    let asked = 0;
    const ok = new StopAll({ ...(base as object), engines: { interruptAll: async () => ++asked } } as never);
    const r = await ok.stopAll({ via: 'browser' });
    expect(asked).toBe(1);
    expect(r.failed).toEqual([]);
    const slow = new StopAll({
      ...(base as object),
      engines: { interruptAll: () => new Promise<number>(() => undefined) },
    } as never);
    const bad = await slow.stopAll({ via: 'browser' });
    expect(bad.failed).toEqual([
      { kind: 'engine', id: null, reason: 'An engine did not answer Stop in time.' },
    ]);
  });
});
