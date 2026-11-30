/**
 * ------------------------------------------------------------------
 *  Title    |  Which model answers next
 *  Ref      |  DESIGN.md §7.2, §8.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  `m` (or the composer's model chip) changes the model the next
 *           |  message goes to. Inside a thread the choice belongs to
 *           |  that thread; on the home screen it is your default for
 *           |  new threads.
 *  How      |  Thread setting → your default (if it can answer) →
 *           |  the routing default, else the cheapest standard model
 *           |  that can (lib/defaultModel.ts). Switching inside a thread
 *           |  saves the setting on the thread, so earlier context
 *           |  carries over and the next message uses the new model.
 *           |  When a flow answers the thread, choosing a model is
 *           |  "use one model instead": the flow is paused in this
 *           |  thread, nowhere else. Switching one step of the flow is
 *           |  in the Who answers menu (thread/WhoAnswers.tsx).
 * ------------------------------------------------------------------
 */

import type { RoutingList } from '@nvx/contracts';
import { isClaudeCodeModel } from '@nvx/contracts/engines';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { withdrawForModelChange } from '../claudecode/live';
import { patchCc } from '../claudecode/store';
import { ccName } from '../engines/api';
import { engineModelView, useEngineCards } from '../engines/cards';
import { helpDone } from '../help/store';
import { tourEvent } from '../help/tourEvent';
import { askFit } from '../models/fit';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { flowKeys, pauseFlowForModel, type ResolvedFlow } from '../thread/flowActions';
import { ApiCallError, api } from './api';
import { canAnswer, keys, useModels, useThread } from './data';
import { pickDefaultModel } from './defaultModel';
import { queryClient } from './query';
import type { ModelView, ThreadView } from './types';

export function useThreadIdFromRoute(): string | undefined {
  return useRouterState({
    select: (s) => (s.location.pathname.startsWith('/t/') ? s.location.pathname.split('/')[2] : undefined),
  });
}

function engineById(
  cards: readonly import('@nvx/contracts').EngineCard[] | undefined,
  id: string,
): ModelView | undefined {
  const c = cards?.find((x) => x.model_id === id);
  return c ? engineModelView(c) : undefined;
}

export function useCurrentModel(threadId?: string): ModelView | undefined {
  const models = useModels().data ?? [];
  const thread = useThread(threadId);
  const demo = useUi((s) => s.demo);
  const fallbackId = useUi((s) => s.live.modelId);
  const cards = useEngineCards().data;
  // An engine (acp/<id>) is not in the models list: its card stands in so the chip names it.
  const byId = (id: string | null | undefined) =>
    id ? (models.find((m) => m.id === id) ?? engineById(cards, id)) : undefined;
  const fromThread = byId(thread.data?.model);
  const fromDefault = byId(fallbackId);
  const chosen = canAnswer(fromThread) ? fromThread : canAnswer(fromDefault) ? fromDefault : undefined;
  // Routing is asked only when nothing was chosen that can answer.
  const routingDefault = useRoutingDefault(!chosen && !demo);
  if (chosen) return chosen;
  // Nothing chosen: the routing default, else the cheapest standard model (lib/defaultModel.ts).
  // Never the first one listed: a lineup that lists its dearest model first would make it the default.
  return pickDefaultModel(models, routingDefault.data);
}

/** The first ready model of chat.default, which is what Core uses when you chose none. */
function useRoutingDefault(enabled: boolean) {
  return useQuery({
    queryKey: ['routing'],
    queryFn: () => api.get<RoutingList>('/routing').then((r) => r.items),
    select: (items) => items.find((i) => i.task_class === 'chat.default')?.chain[0] ?? null,
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/**
 * A thread bound to a Claude Code session keeps it whichever model answers
 * next (docs/engines.md): a Claude Code model carries the session on, any
 * other answers through the gateway until you switch back.
 */
export function chooseInClaudeCodeThread(threadId: string, entry: { id: string; name: string }): void {
  const toClaude = isClaudeCodeModel(entry.id);
  if (toClaude) patchCc(threadId, { model: ccName(entry.id), other: null });
  else patchCc(threadId, { other: { id: entry.id, name: entry.name } });
  // An approval the running turn waits on was asked under the old model: withdraw it.
  void withdrawForModelChange(threadId);
  helpDone('switch-model');
  notify({
    level: 'success',
    title: toClaude
      ? `Next message goes to Claude Code (${entry.name})`
      : `Next message goes to ${entry.name}`,
    body: toClaude
      ? 'The session carries on, with what other models said since given as context.'
      : 'The thread keeps its Claude Code session. Switch back any time.',
  });
}

const boundToClaudeCode = (threadId: string) =>
  !useUi.getState().demo && !!queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.claudeCode;

/** `fitted`: the person already chose to summarise for this model (models/fit.ts), so it is not asked again. */
export async function chooseModel(model: ModelView, threadId?: string, fitted = false): Promise<void> {
  if (threadId && boundToClaudeCode(threadId) && canAnswer(model)) {
    chooseInClaudeCodeThread(threadId, model);
    return;
  }
  // Pickers offer only models that can answer; this guards a stale list.
  if (!canAnswer(model)) {
    notify({
      level: 'warn',
      title: `${model.name} can't answer yet`,
      body:
        model.status === 'needs_key'
          ? 'Add its key in Settings → Models first.'
          : model.status === 'signed_out'
            ? 'Sign in to Claude Code in Settings → Models first.'
            : model.status === 'not_pulled'
              ? 'Download it in Settings → Models, or pull it into Ollama, first.'
              : 'Turn it on in Settings → Models first.',
    });
    return;
  }
  // HO1: a thread the model's window will not hold waits for the person's word (models/FitNotice.tsx).
  if (threadId && !fitted && !useUi.getState().demo && (await askFit(threadId, model))) return;
  // LM1: an Ollama model starts loading as soon as it is picked, so the first message does not wait.
  // Fetched on the first pick, so it is not part of the first download.
  void import('../models/warming').then((m) => m.warmOnPick(model));
  // Your default changes only from outside a thread (or in demo mode, where
  // a thread has nowhere to keep its own choice).
  helpDone('switch-model');
  tourEvent('model-changed');
  if (!threadId || useUi.getState().demo) {
    useUi.getState().setModel(model.id);
    return;
  }
  // A flow answers this thread: choosing a model means "use one model instead".
  // The flow is paused in this thread only; the chip says so and the palette turns it back on.
  const resolved = queryClient.getQueryData<ResolvedFlow>(flowKeys.resolve(threadId));
  if (resolved?.flow) {
    await pauseFlowForModel(threadId, model, resolved.flow.name);
    return;
  }
  // Optimistic: the next send reads the cached thread, so it must change
  // now, not when the PATCH returns. Roll back if Core refuses.
  const before = queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.model ?? null;
  queryClient.setQueryData<ThreadView>(keys.thread(threadId), (t) => (t ? { ...t, model: model.id } : t));
  try {
    await api.patch(`/threads/${threadId}`, { model: model.id });
    notify({
      level: 'success',
      title: `Next message goes to ${model.name}`,
      body: 'Earlier messages in this thread carry over.',
    });
  } catch (error) {
    queryClient.setQueryData<ThreadView>(keys.thread(threadId), (t) => (t ? { ...t, model: before } : t));
    notify({
      level: 'error',
      title: error instanceof ApiCallError ? error.body.error.title : 'The model could not be changed',
      body: error instanceof ApiCallError ? error.body.error.hint : 'Try again.',
    });
  }
}
