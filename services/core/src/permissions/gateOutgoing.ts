/**
 * ------------------------------------------------------------------
 *  Title    |  What goes out, read after every floor and policy
 *  Ref      |  SC3b, SC4 · DESIGN.md §5.15 · moved out of gate.ts
 *           |  unchanged (the file was at its line cap)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A message that leaves (mail, chat, a pull request, a
 *           |  webhook, a tool server's write) is read once more:
 *           |  harm_intent on a bulk send, and the need-to-know check
 *           |  on a message from a Sensitive notebook.
 *  How      |  `createOutgoing(deps)` returns the check the gate runs
 *           |  after decide(); it can only make the answer stricter.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { BULK_RECIPIENTS, type HarmIntent } from '../safety/harmIntent';
import { askReason, type NeedToKnow, trimMessage } from '../safety/needToKnow';
import { outward } from './auto/sources';
import { principalKind } from './cedar';
import type { DecisionResult } from './decide';
import type { GateRequest } from './gate';
import { destinationOf, messageText } from './gateText';
import { isSend, recipientsOf } from './harm';

export function createOutgoing(deps: { harmIntent?: HarmIntent; needToKnow?: NeedToKnow }) {
  /** SC4: trims already asked of a message (one rewrite, then it asks), by run, action and destination. */
  const rewrites = new Map<string, number>();

  /**
   * SC3b and SC4: what goes out is read once every floor and policy has had its say, and can only make the answer
   * stricter: a bulk send that reads as harm asks or is refused, and a message from a Sensitive notebook is
   * allowed, trimmed (the agent is told which kinds of detail to remove) or asked about. Null: nothing to add.
   */
  const outgoing = async (
    req: GateRequest,
    resource: string,
    scope: EffectiveScope | null,
  ): Promise<DecisionResult | null> => {
    const call = { action: req.action, resource: req.resource, args: req.args };
    // Only a message that leaves: mail, chat, a pull request or comment, a webhook, a tool server's write.
    if (
      !outward(call) ||
      req.action === 'shell.exec' ||
      /^git\./.test(req.action) ||
      /^shell:/.test(req.resource)
    )
      return null;
    const text = messageText(req.args);
    if (deps.harmIntent && isSend({ action: req.action, ...(req.tool && { tool: req.tool }) })) {
      const n = recipientsOf(req.args);
      if (n >= BULK_RECIPIENTS) {
        const h = await deps.harmIntent.check({
          text,
          kind: 'bulk_send',
          recipients: n,
          private: scope?.private ?? false,
          traceId: req.traceId,
        });
        // A clear case the fixed rules can see is refused; a model's "no" is never final: it asks.
        if (h.verdict === 'refuse' && h.by === 'rules')
          return {
            outcome: 'deny',
            via: 'floor',
            tier: req.toolTier,
            resource,
            reason: `${h.reason} Change the message or the list, or send it yourself.`,
            policyId: 'safety.harm_intent',
            code: 'safety.harm_intent',
            rung: 'rules',
          };
        if (h.verdict !== 'clear')
          return {
            outcome: 'ask',
            tier: 'critical',
            resource,
            suggestions: [],
            reason: h.reason,
            rule: 'safety.harm_intent',
            rung: h.by === 'model' ? 'model' : 'rules',
          };
      }
    }
    if (deps.needToKnow && text.trim()) {
      const destination = destinationOf(req);
      const key = `${req.runId ?? 'none'}|${req.action}|${destination}`;
      const r = await deps.needToKnow.crossing({
        boundary: 'outside',
        text,
        from: {
          runId: req.runId,
          threadId: req.scope.threadId ?? null,
          notebookId: req.scope.notebookId ?? null,
        },
        destination,
        authoredBy: principalKind(req.principal) === 'user' ? 'person' : 'agent',
        rewrites: rewrites.get(key) ?? 0,
        traceId: req.traceId,
      });
      if (r.verdict === 'trim') {
        rewrites.set(key, (rewrites.get(key) ?? 0) + 1);
        if (rewrites.size > 5_000) rewrites.delete(rewrites.keys().next().value as string);
        return {
          outcome: 'deny',
          via: 'floor',
          tier: req.toolTier,
          resource,
          reason: trimMessage(r.info),
          policyId: 'ntk.trim',
          code: 'ntk.trim',
          rung: r.info.rung === 'larger_model' ? 'larger_model' : r.info.rung === 'cache' ? 'cache' : 'model',
          ntk: r.info,
        };
      }
      if (r.verdict === 'ask')
        return {
          outcome: 'ask',
          tier: 'critical',
          resource,
          suggestions: [],
          reason: askReason(r.info),
          rule: 'ntk.ask',
          rung: r.info.rung === 'rules' ? 'rules' : r.info.rung === 'larger_model' ? 'larger_model' : 'model',
          ntk: r.info,
        };
    }
    return null;
  };
  return outgoing;
}
