/**
 * ------------------------------------------------------------------
 *  Title    |  One short model answer for describing a run
 *  Ref      |  M13a item 1 · handoff/draft.ts (the same way of asking)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give `modelDescriber` its model: the cheapest ready
 *           |  model that can read the request, asked through the
 *           |  gateway like any helper job.
 *  How      |  `utility.skills` goes through the fabric's chain. A run
 *           |  of a private notebook is read only by a model on this
 *           |  computer; with none, there is no answer and the caller
 *           |  describes the run by code, never by a hosted model.
 *  Note     |  A failure is logged without the text and is no answer.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { isLocalModel } from '../engines/local';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { log } from '../obs/logger';
import type { Complete } from './describe';

export const TASK_CLASS = 'utility.skills';
const MAX_OUTPUT = 500;
const TIMEOUT_MS = 45_000;

export function modelComplete(d: {
  registry: Pick<ModelRegistry, 'chain'>;
  gateway: Pick<Gateway, 'stream'>;
  /** Tests give their own; production uses engines/local. */
  isLocal?: (m: ModelConfig) => boolean;
}): Complete {
  const isLocal = d.isLocal ?? isLocalModel;
  return async (a) => {
    let chain: ModelConfig[];
    try {
      chain = d.registry.chain(TASK_CLASS, null, {
        ctxTokens: Math.ceil((a.system.length + a.user.length) / 3) + MAX_OUTPUT,
        ...(a.localOnly && { local: true }),
      });
    } catch {
      return null;
    }
    if (a.localOnly) chain = chain.filter((m) => isLocal(m));
    if (!chain.length) return null;
    let text = '';
    try {
      for await (const ev of d.gateway.stream(
        chain,
        {
          system: a.system,
          messages: [{ role: 'user', content: a.user }],
          temperature: 0.1,
          maxOutputTokens: MAX_OUTPUT,
        },
        AbortSignal.timeout(TIMEOUT_MS),
        { purpose: 'skills' },
      ))
        if (ev.type === 'chunk' && ev.chunk.type === 'text') text += ev.chunk.delta;
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'a run could not be described by a model');
      return null;
    }
    return text.trim() ? text : null;
  };
}
