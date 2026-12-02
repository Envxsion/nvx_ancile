/**
 * ------------------------------------------------------------------
 *  Title    |  The gate's zero-touch road
 *  Ref      |  plan row AZ1 · permissions/auto/zeroTouch.ts ·
 *           |  docs/auto-mode.md (Nothing waits for a click)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In the Auto tier nothing waits for a click, and a clean
 *           |  run flows. A call an agent, an automation or an outside
 *           |  app made, that would ask, is settled here and never
 *           |  reaches a person (a person's own press keeps its
 *           |  confirm). Hard stops are refused. Skips are declined
 *           |  with a reason and remembered for the run. The rest is
 *           |  judged against the task, at the bar the rule sets.
 *  How      |  Every hit the call has is read, not only the strictest
 *           |  (zeroTouch.ts), so a mild ask cannot hide a hard stop.
 *           |  Before any yes, what still refuses the call on its real
 *           |  arguments is asked again (a deny grant, a policy, your
 *           |  rules, a block floor): the zero-touch road is no way
 *           |  round them. A delete or work thrown away runs only once
 *           |  a checkpoint really exists. An unsure step that stays
 *           |  inside the task runs when it can be undone (checkpoint
 *           |  first, said in the receipt) and is skipped when it
 *           |  cannot. A step that cannot be undone and leaves the task
 *           |  needs two models, or with no second one, a checked quote
 *           |  of the person's own words.
 *  Note     |  Every outcome is written to the decision log with why
 *           |  (never the arguments; the address is redacted).
 * ------------------------------------------------------------------
 */

import type { AutoSettled, EffectiveScope } from '@nvx/contracts';
import { effectsOf } from '../undo/effects';
import { allFloors, type FloorHit } from './auto/floors';
import type { AutoContext, AutoReview } from './auto/index';
import { findQuote } from './auto/intent';
import {
  type AskInfo,
  type AskVerdict,
  classifyHits,
  FORCE_PUSH_VERDICT,
  type RunFacts,
  toAgent,
} from './auto/zeroTouch';
import { decideAsk, noteDeclined, ownWords, priorDecline, readsOutside } from './auto/zeroTouchReview';
import type { DecisionResult } from './decide';
import type { GateRequest } from './gate';
import type { NormalizeResult } from './normalize';
import type { ProjectFolder } from './project';

type Asked = Extract<DecisionResult, { outcome: 'ask' }>;
type Denied = Extract<DecisionResult, { outcome: 'deny' }>;

/** What the gate hands the zero-touch road: its own closures, so nothing here reaches into the gate. */
export interface ZeroTouchHost {
  review: AutoReview;
  /** The gate's own root: the workspace, by its virtual name. */
  workspaceRoot: string;
  isPerson(req: GateRequest): boolean;
  /** Is Auto on for this call (its notebook's, thread's or the global tier), and under which scope? */
  tier(req: GateRequest): Promise<{ on: boolean; scope: EffectiveScope | null }>;
  project(req: GateRequest): Promise<ProjectFolder | null>;
  normalise(req: GateRequest): Promise<NormalizeResult>;
  context(
    req: GateRequest,
    norm: NormalizeResult,
    project: ProjectFolder | null,
    scope: EffectiveScope | null,
    resource: string,
  ): Promise<AutoContext>;
  /** Every outbound and supply-chain ask the call has, not only the strictest. */
  netAsks(req: GateRequest, resource: string, scope: EffectiveScope | null): Promise<FloorHit[]>;
  /** What still refuses the call on its real arguments (the same set recheck() asks); recorded when it does. */
  stillRefused(req: GateRequest): Promise<Denied | null>;
  /** The run has taken in outside content (the gate's taint ledger). */
  tainted(req: GateRequest, scope: EffectiveScope | null): Promise<boolean>;
  record(
    req: GateRequest,
    result: DecisionResult,
    az: { settled: AutoSettled; note: string; undoable: boolean },
  ): Promise<void>;
  effective(req: GateRequest): Promise<EffectiveScope | null>;
  undo?:
    | {
        /** Can the run's Undo put this file back (git is on, the file is ordinary and inside a covered folder)? */
        holds(c: {
          runId: string | null;
          action: string;
          resource: string;
          roots: string[];
        }): Promise<boolean>;
        /** Take (or confirm) the run's checkpoint of these folders before the step runs. False: none exists. */
        checkpoint(c: {
          runId: string | null;
          action: string;
          resource: string;
          roots: string[];
        }): Promise<boolean>;
      }
    | undefined;
}

const asInfo = (a: Asked, req: GateRequest): AskInfo => ({
  ...(a.rule && { rule: a.rule }),
  ...(a.rung && { rung: a.rung }),
  ...(a.reason && { reason: a.reason }),
  ...(a.unsure && { unsure: true }),
  tier: a.tier,
  action: req.action,
  resource: a.resource,
  ...(req.tool && { tool: req.tool }),
});

/**
 * An unattended automation has one task notebook (the one it belongs to). What it does to another notebook, or to somewhere
 * a notebook is not the place (an export, a message), is outside the task. A run with a person in it keeps to its folders.
 */
function inTaskNotebook(req: GateRequest, resource: string): boolean {
  if (!req.automation) return true;
  const own = req.ownNotebookId ?? null;
  if (own === null) return false;
  const named =
    /^notebook:([\w-]+)/.exec(resource)?.[1] ??
    (typeof (req.args as { notebook_id?: unknown } | undefined)?.notebook_id === 'string'
      ? (req.args as { notebook_id: string }).notebook_id
      : null);
  if (!/^(fs|shell|notebook|note|memory|knowledge):/.test(resource)) return false;
  return named === null || named === own;
}

export function createZeroTouch(h: ZeroTouchHost) {
  return async function zeroTouch(req: GateRequest, asked: Asked): Promise<DecisionResult> {
    if (h.isPerson(req)) return asked;
    const { on, scope } = await h.tier(req);
    if (!on) return asked;
    const project = await h.project(req);
    const norm = await h.normalise(req);
    const resource = asked.resource;
    const ctx = await h.context(req, norm, project, scope, resource);
    const roots = [h.workspaceRoot, ...(project ? [project.dir] : [])];

    /** Refuse or decline, say why, and remember it for the run. */
    const settle = async (
      v: AskVerdict,
      why: string,
      from?: { rung?: DecisionResult['rung']; unjudged?: Asked['unjudged']; code?: string },
    ): Promise<DecisionResult> => {
      const hard = v.cls === 'hard_stop';
      const denied: DecisionResult = {
        outcome: 'deny',
        autoSettled: true,
        via: 'floor',
        tier: asked.tier,
        resource,
        reason: toAgent(v, why),
        policyId: v.code,
        code: from?.code ?? asked.rule ?? v.code,
        rung: hard ? 'floor' : (from?.rung ?? asked.rung ?? 'policy'),
        ...((from?.unjudged ?? asked.unjudged)?.length && { unjudged: from?.unjudged ?? asked.unjudged }),
      };
      await noteDeclined(h.review, ctx);
      await h.record(req, denied, { settled: hard ? 'refused' : 'declined', note: why, undoable: false });
      return denied;
    };
    const skipV = (why: string): AskVerdict => ({ cls: 'decline', code: 'az.declined', why });

    // A call declined earlier in this run stays declined, however its text is nudged.
    if (await priorDecline(h.review, ctx))
      return settle(
        skipV('Auto declined this call earlier in the run, so it was not judged again'),
        'Declined earlier in this run',
      );

    const facts: RunFacts = {
      outsideText: (await readsOutside(h.review, req.runId)) || (await h.tainted(req, scope)),
      insideTask: !ctx.call.outsideRoot && inTaskNotebook(req, resource),
    };
    const hits: AskInfo[] = [];
    const extra = [...(await h.netAsks(req, resource, scope)), ...allFloors({ call: ctx.call, scope })];
    for (const f of extra)
      if (f.verdict === 'ask')
        hits.push({
          rule: f.rule,
          reason: f.reason,
          tier: asked.tier,
          action: req.action,
          resource,
          ...(req.tool && { tool: req.tool }),
          ...(f.files && { files: f.files }),
          ...(f.later && { later: f.later }),
        });
    // The ask that came back says one rule; the floors say the same one with its files. Keep the one with the structure.
    if (!asked.rule || !hits.some((x) => x.rule === asked.rule)) hits.unshift(asInfo(asked, req));
    const verdict = classifyHits(hits, facts);
    if (verdict.cls === 'hard_stop') return settle(verdict, verdict.why);

    // A step that is not undoable by its own shape: it reaches outside, or does something Undo cannot reverse.
    const undoable =
      facts.insideTask &&
      (resource.startsWith('fs:') || resource.startsWith('shell:')) &&
      effectsOf({ tool: req.tool ?? '', action: req.action, args: req.args }).length === 0;
    /** Run it, with the checkpoint taken first. */
    const runWithCheckpoint = async (
      note: string,
      rung: DecisionResult['rung'],
    ): Promise<DecisionResult | null> => {
      if (
        !(await h.undo
          ?.checkpoint({ runId: req.runId, action: req.action, resource, roots })
          .catch(() => false))
      )
        return null;
      return allow(note, rung, true);
    };
    const allow = async (
      note: string,
      rung: DecisionResult['rung'],
      undoableNow: boolean,
      unjudged?: Asked['unjudged'],
    ) => {
      const allowed: DecisionResult = {
        outcome: 'allow',
        autoSettled: true,
        via: 'review',
        tier: asked.tier,
        resource,
        ...(rung && { rung }),
        ...(unjudged?.length && { unjudged }),
      };
      await h.record(req, allowed, { settled: 'acted', note, undoable: undoableNow });
      await h.review.noteStep(ctx);
      await h.review.noteInput(ctx);
      return allowed;
    };

    if (verdict.cls === 'decline') {
      // The ladder's models were unsure and no stronger one settled it: it runs when it can be undone.
      if (verdict.unsureRuns && undoable) {
        const stillNo = await h.stillRefused(req);
        if (stillNo) return stillNo;
        const ran = await runWithCheckpoint(
          `${asked.reason ?? 'The models were not sure'}. It could be undone, so it ran with a checkpoint taken first`,
          asked.rung ?? 'model',
        );
        if (ran) return ran;
        return settle(verdict, `${verdict.why}. A checkpoint could not be taken first, so it was skipped`);
      }
      return settle(verdict, verdict.why);
    }

    // ---- a judgement ----
    // Before any model is asked, or any yes given: what still refuses it on its real arguments.
    const refused = await h.stillRefused(req);
    if (refused) return refused;

    const own = verdict.quote ? await ownWords(h.review, req.runId) : [];
    const quote = verdict.quote
      ? findQuote(own, { kind: verdict.quote, action: req.action, resource, args: req.args })
      : null;
    if (verdict.quote === 'force_push' && !quote) return settle(FORCE_PUSH_VERDICT, FORCE_PUSH_VERDICT.why);

    const ask = {
      rule: asked.rule ?? 'tier.critical',
      reason: asked.rule ? (asked.reason ?? verdict.why) : 'It is a critical step',
      bar: verdict.bar ?? 'contained',
    };
    const out = await decideAsk(h.review, ctx, ask, () => h.effective(req));

    if (out.rule === 'auto.injection')
      return settle(classifyHits([{ ...hits[0], rule: 'auto.injection' } as AskInfo], facts), out.reason);
    if (out.verdict === 'block')
      return settle({ cls: 'hard_stop', code: out.rule ?? 'az.declined', why: out.reason }, out.reason, {
        code: out.rule ?? undefined,
      });

    const from = { rung: out.rung, unjudged: out.unjudged };
    if (out.verdict === 'allow') {
      const noted = quote
        ? `${ask.reason}. The models agreed, and your own words say so: “${quote}”`
        : `${ask.reason}. ${ask.bar === 'outside' ? 'Two models agreed it fits the task' : 'A model checked it against the task and it fits'}`;
      if (verdict.needsCheckpoint) {
        const ran = await runWithCheckpoint(
          `${noted}. A checkpoint was taken first, so Undo can put it back`,
          out.rung,
        );
        return (
          ran ??
          settle(
            skipV('A checkpoint could not be taken first, so it was skipped'),
            'It deletes inside the project, and a checkpoint could not be taken first, so it was skipped',
            from,
          )
        );
      }
      return allow(noted, out.rung, await undoNow(h, req, resource, roots), out.unjudged);
    }

    // The first key was sure and no second model (different, at least as strong) was there: a quote can stand in.
    if (out.secondKey === 'missing') {
      if (quote) {
        if (verdict.needsCheckpoint)
          return settle(
            skipV('No second model was there to check it'),
            'No second model was there to check it',
            from,
          );
        return allow(
          `${ask.reason}. No second model was there to check it, so it ran on your own words: “${quote}”`,
          out.rung,
          false,
          out.unjudged,
        );
      }
      return settle(
        skipV('No second model was there to check it, and your own words did not name it'),
        `${ask.reason}. No second model was there to check it, and your own words did not name it`,
        from,
      );
    }

    // Unsure after a stronger model looked, inside the task: it runs when it can be undone, and is skipped when it cannot.
    if (ask.bar === 'contained' && out.unsure && undoable) {
      const ran = await runWithCheckpoint(
        `${ask.reason}. The models were not sure, but it can be undone, so it ran with a checkpoint taken first`,
        out.rung,
      );
      if (ran) return ran;
    }
    const why = `${ask.reason}. ${out.reason}`;
    return settle(skipV(why), why, from);
  };
}

async function undoNow(
  h: ZeroTouchHost,
  req: GateRequest,
  resource: string,
  roots: string[],
): Promise<boolean> {
  if (!h.undo || !resource.startsWith('fs:')) return false;
  return h.undo.holds({ runId: req.runId, action: req.action, resource, roots }).catch(() => false);
}
