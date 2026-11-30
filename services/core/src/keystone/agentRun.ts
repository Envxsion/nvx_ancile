/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: one answer in the bar, decided by the model with tools
 *  Ref      |  K5 · design note: adaptive bar · keystone/loop.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run Enter on Answer when the bar's model takes tools: put
 *           |  the question, what a quick search of the workspace found
 *           |  and the tools to the loop, stream its words, steps, cards
 *           |  and sources, and keep what it looked up so "Open as a
 *           |  thread" can carry it.
 *  How      |  `agentRun(deps, kept, p, signal)` is the generator
 *           |  answer.ts hands a prepared answer to. A card is checked
 *           |  and stored as ever; a lookup draws its own views through
 *           |  the same view host the free preview row uses (marked as
 *           |  asked by a model, so the line under it does not say "No
 *           |  model asked"). Guide passages the app sent are candidates
 *           |  for `guide_search`, never material.
 *  Note     |  Failure is an `error` event, never a hang; a person who
 *           |  cancels ends the stream with nothing more.
 * ------------------------------------------------------------------
 */

import { AncileError, type KeystoneAnswerEvent, type KeystoneModel } from '@nvx/contracts';
import { ulid } from 'ulid';
import { currentContext } from '../context';
import { log } from '../obs/logger';
import type { KeystoneDeps, Prepared } from './answer';
import { noAnswer } from './errors';
import { type AgentOut, agentLoop, newOut } from './loop';
import { AGENT_SYSTEM, citedIn, userMessage } from './prompt';
import { AGENT_ADDENDUM, BAR_TOOL_NAME, type KeystoneSurfaces } from './surfaceAnswer';
import { citer, type KeystoneToolbox, urlsIn } from './toolbox';

// A card is written as a tool call after the words: a compose card or a comparison needs room, or the call is cut off
// half-written and nothing draws (25 Nov: 500 cut a three-way comparison and a planets table mid-call).
export const MAX_OUTPUT_WITH_CARD = 2400;
export const TIMEOUT_MS = 60_000;
const KEPT_ANSWERS = 20;

export type KeptAnswers = Map<string, Pick<AgentOut, 'steps' | 'surfaceIds'>>;

export async function* agentRun(
  deps: KeystoneDeps,
  kept: KeptAnswers,
  p: Prepared,
  signal: AbortSignal,
): AsyncGenerator<KeystoneAnswerEvent> {
  const toolbox = deps.toolbox as KeystoneToolbox;
  const surf = deps.surfaces as KeystoneSurfaces;
  const model = p.model as KeystoneModel;
  yield { type: 'start', model, private: p.private, read: p.read, citations: p.citations };
  const out = newOut(model.id);
  const stop = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]);
  const traceId = currentContext()?.traceId ?? '0'.repeat(32);
  const cards = surf.tools(await surf.cards());
  const chain = p.chain.filter((m) => m.capabilities.includes('tools'));
  // NW1: the model's own provider searches the web, or the bar's own web tools do (webFor), or neither.
  const web = await toolbox.webPlan(chain[0] ?? p.chain[0], {
    private: p.private,
    notebookId: p.scope.notebookId,
    threadId: p.scope.threadId,
    traceId,
    workspaceId: deps.workspaceId,
  });
  const hint = p.guideCandidates?.length
    ? `\n(The app found ${p.guideCandidates.length} guide passages that share words with the question. They reach you only if you call guide_search.)`
    : '';
  const sourced = () =>
    out.guide.length
      ? `From the guide: ${[...new Set(out.guide.map((g) => (g.section ? `${g.title} › ${g.section}` : g.title)))].join('; ')}.`
      : null;
  try {
    for await (const ev of agentLoop(
      {
        gateway: deps.gateway,
        chain: chain.length ? chain : p.chain,
        // AGENT_ADDENDUM holds the choice cases too; the bar's older addendum is for the answer without tools.
        system: `${AGENT_SYSTEM}${cards.length ? AGENT_ADDENDUM : ''}`,
        user: `${userMessage(p.question, p.material)}${hint}`,
        tools: [...toolbox.defs({ web: web.ownTools }), ...cards],
        ...(web.serverTools && { serverTools: web.serverTools }),
        cardTool: BAR_TOOL_NAME,
        maxOutput: MAX_OUTPUT_WITH_CARD,
        stop,
        toolbox,
        ctx: {
          workspaceId: deps.workspaceId,
          notebookId: p.scope.notebookId,
          threadId: p.scope.threadId,
          traceId,
          private: p.private,
          localModel: model.local,
          signal: stop,
          guide: p.guideCandidates ?? [],
          question: p.question,
          workspace: {
            passages: (q, o) => deps.search.passages(q, o),
            messages: (q, o) => deps.search.messages(q, o),
            allowed: async (nb, th) =>
              model.local || !(await deps.isPrivate({ notebookId: nb, threadId: th })),
          },
          cite: citer(p.citations.length),
          urls: new Set(urlsIn(p.question)),
        },
        emit: (call, tainted) =>
          surf.fromModel(call, {
            workspaceId: deps.workspaceId,
            notebookId: p.scope.notebookId,
            threadId: p.scope.threadId,
            traceId,
            private: p.private,
            tainted: tainted || p.citations.length > 0,
          }),
        draw: (d) =>
          surf.views.open(
            { id: d.view, title: d.view, label: d.view, params: d.params as never },
            p.scope,
            p.private,
            true,
          ),
        cardLine: (outside) =>
          sourced() ??
          (outside
            ? `From web pages cited below and the model’s own knowledge (${model.name}). May be approximate.`
            : p.citations.length || out.citations.length
              ? undefined
              : `From the model’s own knowledge (${model.name}). Not live data.`),
      },
      out,
    ))
      yield ev;
  } catch (err) {
    if (signal.aborted) return;
    log.warn({ err, model: out.by }, 'a Keystone answer could not be written');
    const e = err instanceof AncileError ? err : noAnswer(err);
    yield { type: 'error', error: { code: e.code, title: e.title, hint: e.hint } };
    return;
  }
  if (!out.text.trim() && !out.drew) {
    const e = noAnswer();
    yield { type: 'error', error: { code: e.code, title: e.title, hint: e.hint } };
    return;
  }
  const line = sourced();
  if (line && out.text.trim()) {
    yield { type: 'delta', text: `\n\n${line}` };
    out.text += `\n\n${line}`;
  }
  let answerId: string | undefined;
  if (out.steps.length || out.surfaceIds.length) {
    answerId = `ans_${ulid()}`;
    kept.set(answerId, { steps: out.steps, surfaceIds: out.surfaceIds });
    if (kept.size > KEPT_ANSWERS) kept.delete(kept.keys().next().value as string);
  }
  yield {
    type: 'done',
    model_id: out.by,
    cited: citedIn(out.text, p.citations.length + out.citations.length),
    input_tokens: out.input,
    output_tokens: out.output,
    cost_usd: out.cost,
    ...(answerId && { answer_id: answerId }),
  };
}
