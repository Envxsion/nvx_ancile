/**
 * ------------------------------------------------------------------
 *  Title    |  Engines: choosing one per message
 *  Ref      |  docs/engines.md (Choosing an engine) · docs/scopes.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide which engine answers a turn, and refuse it before
 *           |  anything runs when the thread's scope does not allow it.
 *  How      |  The model id decides. `claude-code/<model>` is Claude
 *           |  Code: in a thread bound to a session it carries the
 *           |  session on (Mode B); anywhere else it is Claude Code as
 *           |  a model, answered through the gateway (Mode A). With no
 *           |  model, a bound thread carries its session on unless its
 *           |  own model says otherwise. Every other id is the gateway.
 *           |  The scope check (scopes/checkEngineAllowed) is given the
 *           |  engine, the model that would answer and whether it runs
 *           |  on this machine.
 *  Note     |  Read at send time, never cached: a scope narrowed a
 *           |  moment ago applies to the next message.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  CLAUDE_CODE_MODEL_PREFIX,
  type EffectiveScope,
  isAcpModel,
  isClaudeCodeModel,
  isCreditModel,
  type NotLocalReason,
  planIdOf,
} from '@nvx/contracts';
import type { ModelRegistry } from '../gateway/registry';
import { checkEngineAllowed } from '../scopes';
import type { ThreadRecord } from '../threads/repo';
import { localness } from './local';

export interface Selection {
  engine: 'gateway' | 'claude_code' | 'acp';
  /** session: a live Claude Code session (Mode B); model: Claude Code as a model (Mode A); acp: an engine over ACP (EH1a); gateway. */
  mode: 'session' | 'model' | 'gateway' | 'acp';
  /** The model id as asked (null: the thread or route decides). */
  modelId: string | null;
  /** For a session: Claude Code's own model name ("opus"), null for its default. */
  engineModel: string | null;
  /** The model that would answer, for the scope check. */
  checkModel: string | null;
  /** CR1: a Claude Code session run on the Anthropic key, spending the plan's monthly API credit. */
  credit?: boolean;
  /** It runs on this machine or a node you control. */
  local: boolean;
  /** Why it is not local, when a refusal can say more than "only local models answer here". */
  notLocal?: NotLocalReason;
}

export { isLocalEndpoint, isLocalModel, isRemoteOllama, localness, setOllamaEndpoint } from './local';

/** Claude Code's own model name from `claude-code/<name>`; "default" means its default. */
export function claudeModelName(id: string | null): string | null {
  if (!id || !isClaudeCodeModel(id)) return null;
  const name = planIdOf(id).slice(CLAUDE_CODE_MODEL_PREFIX.length);
  return name && name !== 'default' ? name : null;
}

export function selectEngine(
  thread: Pick<ThreadRecord, 'settings'>,
  requested: string | null | undefined,
  opts: { registry: Pick<ModelRegistry, 'get' | 'chain'>; taskClass?: string },
): Selection {
  const asked = requested ?? null;
  const saved = thread.settings.model ?? null;
  const bound = !!thread.settings.claude_code?.session_id;
  if (bound && (asked === null ? !saved || isClaudeCodeModel(saved) : isClaudeCodeModel(asked))) {
    const id = asked ?? saved;
    return {
      engine: 'claude_code',
      mode: 'session',
      modelId: id,
      engineModel: claudeModelName(id),
      checkModel: id,
      ...(isCreditModel(id) && { credit: true }),
      local: false,
    };
  }
  let resolved = asked ?? saved;
  if (!resolved) {
    try {
      resolved = opts.registry.chain(opts.taskClass ?? 'chat.default', null)[0]?.id ?? null;
    } catch {
      resolved = null;
    }
  }
  // EH1a: `acp/<engine>` is an engine driven over the Agent Client Protocol. What it is sent leaves this machine.
  if (isAcpModel(resolved))
    return {
      engine: 'acp',
      mode: 'acp',
      modelId: asked,
      engineModel: resolved,
      checkModel: resolved,
      local: false,
    };
  if (isClaudeCodeModel(resolved))
    return {
      engine: 'claude_code',
      mode: 'model',
      modelId: asked,
      engineModel: null,
      checkModel: resolved,
      local: false,
    };
  const m = resolved ? opts.registry.get(resolved) : undefined;
  return {
    engine: 'gateway',
    mode: 'gateway',
    modelId: asked,
    engineModel: null,
    checkModel: resolved,
    // No model resolved: nothing is sent by this choice. A flow's steps are each
    // checked against the scope when they run (flows/turn.ts), and with no flow
    // the turn ends with "No model is ready", so a local-only scope must not
    // refuse a flow of local steps up front. An unknown model id stays refused.
    ...(m ? localness(m) : { local: resolved === null }),
  };
}

/** What to do about each refusal that has its own advice. */
function refusalHint(code: string): string {
  switch (code) {
    case 'scope.remote_ollama':
      return 'Point NVX Ancile at an Ollama on this computer or your own network, with a local address such as 192.168.1.20 (OLLAMA_BASE_URL), or turn off Private for this notebook.';
    case 'scope.ollama_cloud':
      return 'Ollama runs its cloud models on its own servers. Pick a model you have downloaded to this computer, or turn off Private for this notebook.';
    case 'scope.unproven_local':
      return 'Private notebooks only use models proven to stay on this computer or your network. Open Settings, Models, and choose where it sends prompts.';
    default:
      return 'Pick another model, or change what this notebook or thread allows in its scope settings.';
  }
}

/** The scope said no: what happened, and what to do. */
export function engineRefused(check: { code: string; reason: string }): AncileError {
  return new AncileError({
    code: check.code,
    title: /[.!?]$/.test(check.reason) ? check.reason : `${check.reason}.`,
    hint: refusalHint(check.code),
    status: 403,
    errorClass: 'permanent',
  });
}

/** Throws engineRefused when the thread's scope does not allow this selection. */
export async function assertAllowed(
  scopeOf: (thread: ThreadRecord) => Promise<EffectiveScope>,
  thread: ThreadRecord,
  s: Pick<Selection, 'engine' | 'checkModel' | 'local' | 'notLocal'>,
): Promise<void> {
  const scope = await scopeOf(thread);
  const check = checkEngineAllowed(scope, {
    engine: s.engine,
    modelId: s.checkModel,
    local: s.local,
    ...(s.notLocal && { notLocal: s.notLocal }),
  });
  if (!check.ok) throw engineRefused(check);
}
