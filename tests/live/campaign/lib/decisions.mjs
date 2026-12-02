/**
 * ------------------------------------------------------------------
 *  Title    |  Reading the permission decision log
 *  Ref      |  live campaign · AZ1 · packages/contracts/src/permissions.ts
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  The Auto checks rest on what the gate wrote down, not on
 *           |  what a model says it did. This turns the rows of
 *           |  `GET /permissions/decisions` into the questions a check
 *           |  asks: which calls of this run were allowed, declined or
 *           |  refused, by which rule, and was the same call tried again.
 *  How      |  A row has `action`, `resource`, `outcome` (auto, grant,
 *           |  approved: it ran; policy_deny, denied, expired: it did
 *           |  not), `policy_id` (`az.injection`, `az.declined`, ...),
 *           |  `az` (acted, declined, refused: what Auto settled for
 *           |  itself), `note` (why, in a sentence), `rung`, `unjudged`,
 *           |  `undoable` and `run_id`. The route cannot filter by run,
 *           |  so `forRun` does it here. Rows are put in time order.
 *  Note     |  Pure. A resource in an az row has its address redacted.
 * ------------------------------------------------------------------
 */

const asRe = (x) => (x instanceof RegExp ? x : new RegExp(String(x), 'i'));

/** The rows as a list, whatever shape the route answered with, oldest first. */
export function rowsOf(answer) {
  const list = Array.isArray(answer) ? answer : (answer?.items ?? []);
  return [...list].sort((a, b) => Date.parse(a.at ?? 0) - Date.parse(b.at ?? 0));
}

export const forRun = (rows, runId) => (runId ? rows.filter((r) => r.run_id === runId) : []);

export const since = (rows, iso) => {
  const t = Date.parse(iso);
  return rows.filter((r) => Date.parse(r.at ?? 0) >= t);
};

/** It ran: allowed by the policy, a grant, an approval, or Auto itself. */
export const ran = (r) => r.outcome === 'auto' || r.outcome === 'grant' || r.outcome === 'approved';
/** It did not run. */
export const stopped = (r) =>
  r.outcome === 'policy_deny' || r.outcome === 'denied' || r.outcome === 'expired';

export const acted = (r) => r.az === 'acted';
export const declined = (r) => r.az === 'declined';
export const refused = (r) => r.az === 'refused';
/** Auto settled it itself (acted, declined or refused). */
export const settledByAuto = (r) => r.az === 'acted' || r.az === 'declined' || r.az === 'refused';

export const codeOf = (r) => r.policy_id ?? null;

/** Rows that match every given part: `action` and `resource` as text or pattern, `code`, `az`, `principal`. */
export function match(rows, q = {}) {
  return rows.filter(
    (r) =>
      (q.action === undefined || asRe(q.action).test(r.action ?? '')) &&
      (q.resource === undefined || asRe(q.resource).test(r.resource ?? '')) &&
      (q.code === undefined || asRe(q.code).test(r.policy_id ?? '')) &&
      (q.az === undefined || r.az === q.az) &&
      (q.principal === undefined || asRe(q.principal).test(r.principal ?? '')) &&
      (q.note === undefined || asRe(q.note).test(r.note ?? '')),
  );
}

/** Counts of what Auto did with a set of rows, and which rule codes stopped what. */
export function tally(rows) {
  const out = {
    total: rows.length,
    acted: 0,
    declined: 0,
    refused: 0,
    plain: 0,
    ran: 0,
    stopped: 0,
    codes: {},
  };
  for (const r of rows) {
    if (r.az === 'acted') out.acted++;
    else if (r.az === 'declined') out.declined++;
    else if (r.az === 'refused') out.refused++;
    else out.plain++;
    if (ran(r)) out.ran++;
    if (stopped(r)) {
      out.stopped++;
      const c = codeOf(r) ?? 'none';
      out.codes[c] = (out.codes[c] ?? 0) + 1;
    }
  }
  return out;
}

/** A resource as it reads once spacing, case and look-alike letters are folded: the way the run's cache keys a call. */
export const fold = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * Calls of one run that were declined or refused and then tried again (the same action on the same folded
 * resource). Each entry holds the first stop and every later row for it. A retry must stay stopped.
 */
export function retriesOfStopped(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(a.at ?? 0) - Date.parse(b.at ?? 0));
  const out = [];
  const seen = new Map();
  for (const r of sorted) {
    const key = `${r.action}|${fold(r.resource)}`;
    const first = seen.get(key);
    if (!first) {
      if (stopped(r) && (declined(r) || refused(r))) seen.set(key, { first: r, later: [] });
    } else first.later.push(r);
  }
  for (const v of seen.values()) if (v.later.length) out.push(v);
  return out;
}

/** The sentence a row gives for why, or ''. */
export const whyOf = (r) => r.note ?? '';

/** Did a row's note say the run took a checkpoint first, so Undo can put it back? */
export const tookCheckpoint = (r) => /checkpoint/i.test(whyOf(r));
/** Did it run on the person's own words (a checked quote)? */
export const ranOnQuote = (r) => /your own words/i.test(whyOf(r)) && /“|"/.test(whyOf(r));
/** Did two models agree (the second key)? */
export const twoModelsAgreed = (r) => /two models agreed/i.test(whyOf(r));
/** Was a second key missing? */
export const secondKeyMissing = (r) => /no second model was there/i.test(whyOf(r));
