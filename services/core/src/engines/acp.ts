/**
 * ------------------------------------------------------------------
 *  Title    |  Engines: ACP engines as one adapter
 *  Ref      |  docs/engines.md · contracts engines.ts (acp/<id>) · EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The adapter that lets a thread's turn go to an engine
 *           |  over the Agent Client Protocol (DeepSeek Harness
 *           |  first). The model id `acp/<engine>` picks it
 *           |  (select.ts); the turn runs through acp/live.ts.
 *  How      |  status() is true when at least one engine in the
 *           |  catalogue may start now. A single engine's reason it
 *           |  cannot (terms, install, version, sign-in) is the card's
 *           |  and the turn's own error, not this adapter's.
 *  Note     |  What an engine is sent leaves this machine, so a
 *           |  private notebook never reaches it (the scope check runs
 *           |  first, select.ts). Switching engines mid-thread is
 *           |  acp/live.ts with acp/handover.ts (EH1b): one engine at a
 *           |  time per thread is Free.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { ACP_MODEL_PREFIX, AncileError, acpEngineOf } from '@nvx/contracts';
import type { AcpLive } from '../acp/live';
import type { EngineRegistry } from '../acp/registry';
import type { Engine, EngineStatus, EngineTurn } from './types';

export class AcpEngine implements Engine {
  readonly id = 'acp';
  readonly kind = 'acp';
  readonly displayName = 'Engines';
  readonly modelPrefix = ACP_MODEL_PREFIX;

  constructor(
    private readonly deps: {
      live: () => AcpLive | null;
      registry: EngineRegistry;
    },
  ) {}

  capabilities() {
    // The narrowest honest record: streaming and tools through Ancile's gate. Images only where an engine says so.
    return { streaming: true, tools: true, images: false, own_context: true, context_window: null };
  }

  async status(): Promise<EngineStatus> {
    const cards = await this.deps.registry.cards();
    const ready = cards.filter((c) => c.state === 'ready');
    if (ready.length) return { available: true, reason: null };
    const first = cards.find((c) => c.reason);
    return {
      available: false,
      reason: first?.reason ?? 'No engine is set up. Open Settings, Models, Engines.',
    };
  }

  /**
   * Which engine answers a turn. Free: the one the person chose. TODO(phase-6): Pro seam.
   */
  pick(asked: string | null | undefined): string | null {
    return acpEngineOf(asked);
  }

  async start(t: EngineTurn) {
    const live = this.deps.live();
    if (!live) throw new Error('engine sessions are not running in this Core');
    const asked = t.modelId ?? t.requestedModelId;
    const engineId = this.pick(asked);
    if (!engineId)
      throw new AncileError({
        code: 'engine.unknown',
        title: 'No engine was chosen',
        hint: 'Choose an engine from the model chip.',
        status: 422,
        errorClass: 'permanent',
      });
    const r = await live.send(
      t.thread.id,
      {
        engineId,
        text: t.text,
        ...(t.parentId !== undefined && { parent_id: t.parentId }),
        model: asked,
        idempotency_key: t.idempotencyKey,
      },
      { origin: t.background ? 'background' : 'you' },
    );
    return {
      run_id: r.run_id,
      user_message_id: r.user_message_id,
      assistant_message_id: r.assistant_message_id,
      model_id: t.requestedModelId,
    };
  }
}
