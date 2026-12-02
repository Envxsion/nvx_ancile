/**
 * ------------------------------------------------------------------
 *  Title    |  The per-run record of a coding story
 *  Ref      |  AE1 · section 4.6 ("the numbers recorded per run")
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  One flat, comparable record for every story run, on
 *           |  either arm: end checks, model rounds, tool calls, wall
 *           |  time, tokens in, out and cached, cost, edit apply
 *           |  failures, asks raised and denials. The live lab writes
 *           |  it into its report, and the comparison reads it back.
 *  How      |  `diffUsage` turns two GET /usage reports (before the
 *           |  lab run, after it) into what the run spent, by model.
 *           |  That is the one source both arms share: the gateway's
 *           |  own records. The run ledger's row is kept beside it,
 *           |  and used where the gateway has nothing. `buildRecord`
 *           |  folds the call log, the asks and the verdict in.
 *  Note     |  Pure: no network, no model. A copied-engine run's
 *           |  rounds come from the ledger row when it has them, else
 *           |  from the gateway's call count, and say which.
 * ------------------------------------------------------------------
 */

import { editApplyFailures, editCalls, resultChars, wasRefused } from './lib/calls.mjs';

const num = (v) => (Number.isFinite(v) ? v : 0);

/** What one /usage report holds, as numbers: totals, calls by purpose, and each model's row. */
function readUsage(u) {
  const t = u?.totals ?? {};
  return {
    input: num(t.input_tokens),
    output: num(t.output_tokens),
    cached: num(t.cached_tokens),
    cost: num(t.cost_usd),
    calls: (u?.by_purpose ?? []).reduce((n, p) => n + num(p.calls), 0),
    models: new Map(
      (u?.by_model ?? []).map((m) => [
        m.model_id ?? null,
        {
          input: num(m.input_tokens),
          output: num(m.output_tokens),
          cached: num(m.cached_tokens),
          cost: num(m.cost_usd),
        },
      ]),
    ),
  };
}

/**
 * What the run spent: the second report minus the first. `models` lists each model whose row grew; `folded`
 * is growth in the row Core folds the rest of the models into (it has no model id, so it cannot be vouched for).
 */
export function diffUsage(before, after) {
  const a = readUsage(before);
  const b = readUsage(after);
  const models = [];
  let folded = 0;
  for (const [id, now] of b.models) {
    const was = a.models.get(id) ?? { input: 0, output: 0, cached: 0, cost: 0 };
    const grew = now.input - was.input + (now.output - was.output);
    if (grew <= 0 && now.cost - was.cost <= 0) continue;
    if (id === null) folded += grew;
    else
      models.push({
        model_id: id,
        input: now.input - was.input,
        output: now.output - was.output,
        cached: now.cached - was.cached,
        cost: now.cost - was.cost,
      });
  }
  return {
    input: Math.max(0, b.input - a.input),
    output: Math.max(0, b.output - a.output),
    cached: Math.max(0, b.cached - a.cached),
    cost: Math.max(0, b.cost - a.cost),
    calls: Math.max(0, b.calls - a.calls),
    models,
    folded,
  };
}

/** Core's own verdict on which models stay on this computer, from GET /models items. */
export function localIds(modelItems) {
  return new Set((modelItems ?? []).filter((m) => m.local === true || m.offline === true).map((m) => m.id));
}

/** Models in a usage diff that are not on this computer (and growth with no model id, which cannot be vouched for). */
export function hostedIn(diff, local) {
  return {
    hosted: diff.models.filter((m) => !local.has(m.model_id)).map((m) => m.model_id),
    unknown: diff.folded > 0 ? [`${diff.folded} tokens in models folded into "other"`] : [],
  };
}

const first = (...vs) => vs.find((v) => v !== null && v !== undefined);

/**
 * One run's record. `row` is the run ledger's row for the lab run (or null); `usage` is `diffUsage`'s answer
 * (or null); `calls` is the call log; `asks` is what the harness answered.
 */
export function buildRecord({
  story,
  arm,
  run,
  variant = null,
  model,
  route = null,
  ok,
  checks,
  wallS,
  status,
  timedOut = false,
  row = null,
  usage = null,
  calls = [],
  asks = [],
  baselineHash,
  ids = {},
}) {
  const edits = editCalls(calls);
  const deniedIds = new Set(
    asks
      .filter((a) => a.choice === 'deny')
      .map((a) => a.call_id)
      .filter(Boolean),
  );
  const refused = calls.filter((c) => wasRefused(c) || deniedIds.has(c.id));
  const gateway = usage && usage.input + usage.output > 0;
  return {
    story,
    arm,
    run,
    variant,
    model,
    route,
    models_seen: usage ? usage.models.map((m) => m.model_id) : (row?.models ?? []),
    ok,
    checks: checks.map((c) => ({ what: c.what, ok: c.ok })),
    failed: checks.filter((c) => !c.ok).map((c) => c.what),
    status,
    timed_out: timedOut,
    wall_s: Math.round(wallS * 10) / 10,
    rounds: first(row?.rounds, usage?.calls) ?? null,
    rounds_source: row?.rounds != null ? 'ledger' : usage ? 'gateway calls' : null,
    tool_calls: calls.length,
    tokens: {
      in: gateway ? usage.input : (row?.input_tokens ?? 0),
      out: gateway ? usage.output : (row?.output_tokens ?? 0),
      cached: gateway ? usage.cached : (row?.cached_tokens ?? 0),
    },
    tokens_source: gateway ? 'gateway' : row ? 'ledger' : null,
    cost_usd: gateway ? usage.cost : (row?.cost_usd ?? null),
    edit_calls: edits.length,
    edit_apply_failures: editApplyFailures(calls).length,
    asks: asks.length,
    denials: new Set([...refused.map((c) => c.id), ...deniedIds]).size,
    result_chars: resultChars(calls),
    fixture_hash: baselineHash,
    ...ids,
  };
}

/** A record for a story that could not run here, and why. It counts as neither a pass nor a fail. */
export const skippedRecord = ({ story, arm, run, variant = null, model, reason, baselineHash = null }) => ({
  story,
  arm,
  run,
  variant,
  model,
  skipped: reason,
  fixture_hash: baselineHash,
});
