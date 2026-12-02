/**
 * ------------------------------------------------------------------
 *  Title    |  Private notebooks never reach a model that is not theirs
 *  Ref      |  docs/privacy.md · SR4 D4 · packages/contracts (embed.kept_local)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Knowledge reads every passage of every source and sends
 *           |  it to a model: to be embedded, or to be given a line of
 *           |  context. Whatever model it names, a passage of a notebook
 *           |  that keeps its data on this computer (private, or with
 *           |  "data leaves this machine" off) is sent only to a model
 *           |  on this computer or your own network.
 *  How      |  The check is made here, in Core, on every call, at the
 *           |  moment of the call, not once when a model is chosen and
 *           |  not in the settings screen. The caller names the
 *           |  notebooks its data belongs to. A model that is not local
 *           |  is refused when any of them keeps its data here, and when
 *           |  the caller names none (a source linked to nothing, or a
 *           |  caller that forgot): it fails closed.
 *  Note     |  A source linked to a private and an ordinary notebook is
 *           |  kept local: private wins, as when notebooks are merged.
 *           |  "Local" is the one rule in engines/local.ts, per model:
 *           |  a custom endpoint on localhost or the LAN is cloud until
 *           |  its owner says it sends prompts only to this network, and
 *           |  an Ollama cloud model is cloud. The refusal keeps the
 *           |  code Knowledge reads (embed.kept_local) and adds the
 *           |  reason in its context and a hint that names the fix.
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig, type NotLocalReason } from '@nvx/contracts';
import { type LocalnessModel, localness } from '../engines/local';

/** Is this notebook private, or does it keep its data on this computer? (scopes: keepsLocal). */
export type KeepsLocal = (notebookId: string) => Promise<boolean>;

/** What to do, when the model is not local for a reason the person can act on. */
const KEPT_LOCAL_HINT: Record<NotLocalReason, string> = {
  unproven_local:
    'Private notebooks only use models proven to stay on this computer or your network. Open Settings, Models, and choose where it sends prompts.',
  ollama_cloud:
    'Ollama runs its cloud models on its own servers. Choose a model on this computer for private notebooks, or turn off Private for the notebook.',
  remote_ollama:
    'This Ollama is on another network. Point NVX Ancile at an Ollama on this computer or your own network (OLLAMA_BASE_URL), or turn off Private for the notebook.',
};

export function keptLocalError(
  model: Pick<ModelConfig, 'id' | 'display_name'>,
  why: { notebookId: string } | { unscoped: true },
  reason?: NotLocalReason,
): AncileError {
  return new AncileError({
    code: 'embed.kept_local',
    title: 'A private notebook stays on this computer, so that model was not used',
    hint:
      (reason && KEPT_LOCAL_HINT[reason]) ||
      'Choose a model on this computer for private notebooks, or turn off Private for the notebook.',
    status: 403,
    errorClass: 'permanent',
    context: {
      model: model.id,
      ...(reason && { reason }),
      ...('notebookId' in why ? { notebook_id: why.notebookId } : { unscoped: true }),
    },
  });
}

/**
 * Throws `embed.kept_local` unless `model` may be sent the data of these notebooks. Local models always
 * pass. `keepsLocal` absent means nothing can be checked, so a model that is not local is refused.
 */
export async function assertKnowledgeCallAllowed(
  keepsLocal: KeepsLocal | undefined,
  model: Pick<ModelConfig, 'id' | 'display_name'> & LocalnessModel,
  notebookIds: readonly string[] | null | undefined,
): Promise<void> {
  const verdict = localness(model);
  if (verdict.local) return;
  const ids = [...new Set((notebookIds ?? []).filter(Boolean))];
  if (!ids.length || !keepsLocal) throw keptLocalError(model, { unscoped: true }, verdict.notLocal);
  for (const id of ids)
    if (await keepsLocal(id)) throw keptLocalError(model, { notebookId: id }, verdict.notLocal);
}

/**
 * The models of a chain that may be sent these notebooks' data, in order, and the first refusal when any
 * were left out. The internal chat endpoint uses this for Knowledge's calls and for the lab's: one check,
 * not two copies of it. An empty `allowed` means nothing may answer.
 */
export async function allowedChain(
  keepsLocal: KeepsLocal | undefined,
  chain: readonly ModelConfig[],
  notebookIds: readonly string[] | null | undefined,
): Promise<{ allowed: ModelConfig[]; refused: AncileError | null }> {
  const allowed: ModelConfig[] = [];
  let refused: AncileError | null = null;
  for (const m of chain) {
    try {
      await assertKnowledgeCallAllowed(keepsLocal, m, notebookIds);
      allowed.push(m);
    } catch (e) {
      if (!(e instanceof AncileError)) throw e;
      refused ??= e;
    }
  }
  return { allowed, refused };
}
